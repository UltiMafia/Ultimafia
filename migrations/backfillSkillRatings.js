require("dotenv").config();
const fs = require("fs");
const zlib = require("zlib");
const models = require("../db/models");
const skillRating = require("../modules/skillRating");

const {
  DEFAULT_MU,
  DEFAULT_SIGMA,
  MIN_RATED_GAMES,
  RATING_EPOCH,
  FactionPrior,
  AspectSkillRating,
  buildContest,
  buildObservations,
  rateContest,
  decaySkillRating,
  conservativeRankOf,
  computeStandings,
  DEFAULT_CONFIG,
} = skillRating;

function parseArgs(argv) {
  const options = {
    archive: process.env.SKILL_RATING_ARCHIVE || null,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg.startsWith("--archive=")) {
      options.archive = arg.slice("--archive=".length);
    } else if (arg === "--archive") {
      options.archive = argv[i + 1];
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    }
  }
  return options;
}

function readArchiveRecords(file) {
  if (!file) return [];
  const raw = fs.readFileSync(file);
  const text = file.endsWith(".gz")
    ? zlib.gunzipSync(raw).toString("utf8")
    : raw.toString("utf8");
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) return JSON.parse(trimmed);
  return trimmed
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

async function chunkedBulkWrite(model, ops, chunkSize, ordered = false) {
  for (let i = 0; i < ops.length; i += chunkSize) {
    await model.bulkWrite(ops.slice(i, i + chunkSize), { ordered });
  }
}

async function chunkedInsertMany(model, docs, chunkSize) {
  for (let i = 0; i < docs.length; i += chunkSize) {
    await model.insertMany(docs.slice(i, i + chunkSize), { ordered: false });
  }
}

async function loadMergedRecords(archivePath) {
  const archiveRecords = readArchiveRecords(archivePath);
  const mongoGames = await models.Game.find({
    $or: [{ ranked: true }, { competitive: true }],
  })
    .select(
      "id type startTime endTime ranked competitive broken hadBots setup skillRefunded playerIdMap playerAlignmentMap winners players"
    )
    .lean();

  const setupObjectIds = [];
  const mongoSetupKey = (game) => {
    if (game.setupId) return String(game.setupId);
    const raw = game.setup;
    if (
      raw &&
      typeof raw === "object" &&
      raw._bsontype !== "ObjectId" &&
      typeof raw.id === "string"
    ) {
      return raw.id;
    }
    if (raw == null) return "";
    if (typeof raw === "string") return raw;
    if (typeof raw.toHexString === "function") return raw.toHexString();
    return String(raw);
  };
  for (const game of mongoGames) {
    const key = mongoSetupKey(game);
    if (/^[0-9a-fA-F]{24}$/.test(key)) setupObjectIds.push(key);
  }
  const setupIdByObjectId = new Map();
  if (setupObjectIds.length > 0) {
    const setups = await models.Setup.find({ _id: { $in: setupObjectIds } })
      .select("_id id")
      .lean();
    for (const setup of setups) {
      setupIdByObjectId.set(String(setup._id), String(setup.id));
    }
  }

  const merged = new Map();
  for (const game of mongoGames) {
    if (!game.id) continue;
    const rawSetupKey = mongoSetupKey(game);
    const setupId = setupIdByObjectId.get(rawSetupKey) || rawSetupKey;
    merged.set(game.id, { ...game, setupId });
  }
  for (const record of archiveRecords) {
    if (!record || !record.id) continue;
    const existing = merged.get(record.id);
    merged.set(record.id, {
      ...existing,
      ...record,
      // A game refunded on the site must stay refunded even if the archive
      // still contains it.
      skillRefunded: existing?.skillRefunded === true,
    });
  }

  return {
    archiveCount: archiveRecords.length,
    mongoGameCount: mongoGames.length,
    mongoGameIds: new Set(mongoGames.map((game) => game.id).filter(Boolean)),
    merged,
  };
}

async function backfillSkillRatings(options = {}) {
  const { archive = null, dryRun = false, log = console.log } = options;
  const startedAt = Date.now();
  const {
    archiveCount,
    mongoGameCount,
    mongoGameIds,
    merged,
  } = await loadMergedRecords(archive);

  const candidates = [];
  for (const record of merged.values()) {
    if (!(record.ranked || record.competitive)) continue;
    if (record.type && record.type !== "Mafia") continue;
    if (record.broken || record.hadBots || record.skillRefunded) continue;
    if ((Number(record.startTime) || 0) < RATING_EPOCH) continue;
    candidates.push(record);
  }
  candidates.sort((a, b) => {
    const timeDiff = (Number(a.startTime) || 0) - (Number(b.startTime) || 0);
    if (timeDiff !== 0) return timeDiff;
    return String(a.id).localeCompare(String(b.id));
  });

  const existingUserIds = new Set(
    (
      await models.User.find({}, { id: 1, _id: 0 }).select("id").lean()
    ).map((user) => user.id)
  );

  log(
    `Merged ${merged.size} candidate records (${archiveCount} archive + ${mongoGameCount} Mongo ranked/competitive); ` +
      `${candidates.length} are in the rated window (>= ${new Date(
        RATING_EPOCH
      ).toISOString()}).`
  );

  const prior = new FactionPrior();
  const state = new Map();
  const historyEntries = [];
  const changesByGameId = new Map();
  let ratedGames = 0;
  let skippedGames = 0;

  for (let index = 0; index < candidates.length; index += 1) {
    const record = candidates[index];
    const contest = buildContest(record, { setupId: record.setupId });
    if (!contest) {
      skippedGames += 1;
      continue;
    }

    const preGame = {};
    for (const group of contest.members) {
      for (const userId of group) {
        const stored = state.get(userId) || {
          mu: DEFAULT_MU,
          sigma: DEFAULT_SIGMA,
          lastRatedAt: 0,
          gamesPlayed: 0,
        };
        const elapsed =
          stored.lastRatedAt > 0
            ? (Number(record.endTime) || 0) - stored.lastRatedAt
            : 0;
        const decayed = decaySkillRating(stored.mu, stored.sigma, elapsed);
        preGame[userId] = new AspectSkillRating(decayed.mu, decayed.sigma);
      }
    }

    const updated = rateContest(contest, preGame, prior, DEFAULT_CONFIG);
    const changes = [];
    const endTime = Number(record.endTime) || Number(record.startTime) || 0;
    for (const group of contest.members) {
      for (const userId of group) {
        const before = preGame[userId];
        const after = updated[userId];
        const stored = state.get(userId) || {
          mu: DEFAULT_MU,
          sigma: DEFAULT_SIGMA,
          lastRatedAt: 0,
          gamesPlayed: 0,
        };
        const muDelta = after.rating - before.rating;
        const sigmaDelta = after.uncertainty - before.uncertainty;
        state.set(userId, {
          mu: after.rating,
          sigma: after.uncertainty,
          lastRatedAt: endTime,
          gamesPlayed: stored.gamesPlayed + 1,
        });
        changes.push({ userId, muDelta, sigmaDelta });
        historyEntries.push({
          userId,
          gameId: record.id,
          endTime,
          mu: after.rating,
          sigma: after.uncertainty,
          conservativeRank: after.getRank(),
          muDelta,
          sigmaDelta,
        });
      }
    }
    prior.applyObservations(buildObservations(contest));
    if (mongoGameIds.has(record.id)) changesByGameId.set(record.id, changes);
    ratedGames += 1;
    if (ratedGames % 1000 === 0) {
      log(`  rated ${ratedGames} games (${index + 1}/${candidates.length})...`);
    }
  }

  const existingState = new Map(
    Array.from(state.entries()).filter(([userId]) => existingUserIds.has(userId))
  );
  const standingsNow = computeStandings(
    Array.from(existingState.entries()).map(([id, stored]) => ({
      id,
      skillRating: {
        mu: stored.mu,
        sigma: stored.sigma,
        gamesPlayed: stored.gamesPlayed,
        lastRatedAt: stored.lastRatedAt,
      },
    })),
    Date.now()
  );
  const ratingThresholdCounts = {};
  for (const threshold of [25, MIN_RATED_GAMES, 75, 100]) {
    ratingThresholdCounts[threshold] = Array.from(existingState.values()).filter(
      (stored) => stored.gamesPlayed >= threshold
    ).length;
  }

  const factionRows = prior.rows();
  const historyDocs = historyEntries.filter((entry) =>
    existingUserIds.has(entry.userId)
  );
  const elapsedSeconds = Math.max(0, (Date.now() - startedAt) / 1000).toFixed(1);
  log(
    `Replay complete in ${elapsedSeconds}s: rated ${ratedGames} games, skipped ${skippedGames}, ` +
      `${existingState.size} players updated, ${historyDocs.length} rating-history points, ` +
      `${factionRows.length} faction-stat rows.`
  );
  log(`Players by games-played threshold: ${JSON.stringify(ratingThresholdCounts)}`);
  log("Current top 10 (effective ratings with inactivity decay):");
  for (const entry of standingsNow.slice(0, 10)) {
    log(
      `  #${entry.rank} ${entry.userId} mu=${entry.mu.toFixed(2)} sigma=${entry.sigma.toFixed(
        2
      )} score=${entry.conservativeRank.toFixed(2)} (${entry.tier}) games=${entry.gamesPlayed}`
    );
  }

  if (dryRun) {
    log("Dry run: no database writes performed.");
    return {
      dryRun: true,
      ratedGames,
      skippedGames,
      players: existingState.size,
      historyPoints: historyDocs.length,
      factionRows: factionRows.length,
    };
  }

  log("Writing rating state to MongoDB...");
  const defaultRank = conservativeRankOf(DEFAULT_MU, DEFAULT_SIGMA);
  await models.User.updateMany(
    {},
    {
      $set: {
        "skillRating.mu": DEFAULT_MU,
        "skillRating.sigma": DEFAULT_SIGMA,
        "skillRating.gamesPlayed": 0,
        "skillRating.conservativeRank": defaultRank,
        "skillRating.lastRatedAt": 0,
      },
    }
  );
  const userOps = Array.from(existingState.entries()).map(([userId, stored]) => ({
    updateOne: {
      filter: { id: userId },
      update: {
        $set: {
          "skillRating.mu": stored.mu,
          "skillRating.sigma": stored.sigma,
          "skillRating.gamesPlayed": stored.gamesPlayed,
          "skillRating.conservativeRank": conservativeRankOf(
            stored.mu,
            stored.sigma
          ),
          "skillRating.lastRatedAt": stored.lastRatedAt,
        },
      },
    },
  }));
  await chunkedBulkWrite(models.User, userOps, 500);

  await models.SkillRatingHistory.deleteMany({});
  await chunkedInsertMany(models.SkillRatingHistory, historyDocs, 1000);
  await models.FactionStat.deleteMany({});
  if (factionRows.length > 0) {
    await models.FactionStat.insertMany(factionRows);
  }

  // Clear stale deltas produced by the old algorithm, then attach the new
  // deltas to the games whose documents are still in Mongo.
  await models.Game.updateMany({}, { $set: { skillRatingChanges: [] } });
  const gameOps = Array.from(changesByGameId.entries()).map(
    ([gameId, changes]) => ({
      updateOne: {
        filter: { id: gameId },
        update: { $set: { skillRatingChanges: changes } },
      },
    })
  );
  await chunkedBulkWrite(models.Game, gameOps, 500);
  log(
    `Updated ${userOps.length} users, ${historyDocs.length} history points, ` +
      `${factionRows.length} faction rows, ${gameOps.length} game delta records.`
  );
  return {
    dryRun: false,
    ratedGames,
    skippedGames,
    players: existingState.size,
    historyPoints: historyDocs.length,
    factionRows: factionRows.length,
    gamesWithChanges: gameOps.length,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      "Usage: node migrations/backfillSkillRatings.js [--archive=file.jsonl[.gz]] [--dry-run]\n" +
        "Replays all rated Mafia games from the archive and/or Mongo chronologically, " +
        "rebuilding user skill ratings, rating history, faction prior counts, and game deltas."
    );
    return;
  }
  const db = require("../db/db");
  await db.promise;
  try {
    await backfillSkillRatings(options);
  } finally {
    const mongoose = require("mongoose");
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Backfill failed:", err);
    process.exit(1);
  });
}

module.exports = { backfillSkillRatings, parseArgs, readArchiveRecords };
