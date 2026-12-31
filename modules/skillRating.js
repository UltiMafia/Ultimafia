const models = require("../db/models");
const { getSiteSetting, setSiteSetting } = require("./siteSettings");

const DEFAULT_MU = 25.0;
const DEFAULT_SIGMA = DEFAULT_MU / 3.0;

// Rated games a player must accumulate before their rating is shown anywhere
// (leaderboard, profile, miniprofile). Counts `skillRating.gamesPlayed`, i.e.
// completed ranked/competitive games that produced a valid faction result,
// net of mod refunds -- NOT the player's total game count.
//
// 25 was too noisy: on the archive history, players with 25-49 rated games
// add little to the leaderboard while their ratings are still settling.
// Requiring 50 improved rank-vs-future-performance correlation noticeably
// (see the PR description) and still leaves the ladder well populated.
const MIN_RATED_GAMES = 50;

// Games before this are not rated: the archived ranked ladder starts in late
// April 2026. Used by the archive import; live games are always after it.
const RATING_EPOCH = 1776830400000; // 2026-04-22T04:00:00Z

// Rating model parameters, selected on the first 70% of the archived games
// and verified on the held-out last 30% (prequential: each game is predicted
// before it updates ratings or the faction prior).
const BETA = 18.0;
const DYNAMICS_FACTOR = 0.02;
const SIGMA_MIN_SQ = 0.01;

// Leaderboard score is mu - RANK_SIGMA_MULTIPLIER * sigma. Under this model
// sigma shrinks slowly, so the old 3-sigma penalty mostly ranked players by
// games played and scored worse against future results. On held-out games a
// half-sigma penalty ties ranking by mu while still breaking ties against
// high-uncertainty players.
const RANK_SIGMA_MULTIPLIER = 0.5;

// Inactivity decay: after 30 days without a rated game, mu mean-reverts
// toward the 25 prior and sigma recovers toward its initial 8.33 uncertainty,
// each with a 90-day half-life. Players who stop playing drift down the board
// instead of holding a stale rating forever. A grace period means playing at
// least once a month costs nothing.
const DECAY_GRACE_DAYS = 30;
const DECAY_HALF_LIFE_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

// Hierarchical empirical-Bayes faction prior: setup -> faction sizes -> global.
// K values are pseudo-game counts; they let a brand new setup borrow the win
// rate of the same faction match-up at the same sizes immediately.
const PRIOR_K_SETUP = 300;
const PRIOR_K_SIZE = 100;
const PRIOR_K_GLOBAL = 4;

const PRIOR_SCOPES = ["global", "size", "setup"];

// While a full archive backfill is running it reads a snapshot and rewrites all
// rating-derived collections. Live rated-game finalization and moderator
// refunds wait on this lock so a concurrently finishing game cannot be erased
// by the rebuild. A stale lock (crashed migration) expires automatically.
const RATING_BACKFILL_LOCK_KEY = "skillRatingBackfill";
const RATING_BACKFILL_LOCK_TTL_MS = 30 * 60 * 1000;
const RATING_BACKFILL_WAIT_TIMEOUT_MS = 15 * 60 * 1000;
const RATING_BACKFILL_WAIT_POLL_MS = 200;

class AspectSkillRating {
  constructor(rating = DEFAULT_MU, uncertainty = DEFAULT_SIGMA) {
    this.rating = rating;
    this.uncertainty = uncertainty;
  }

  getRank() {
    return this.rating - RANK_SIGMA_MULTIPLIER * this.uncertainty;
  }
}

const DEFAULT_RATING = Object.freeze({
  rating: DEFAULT_MU,
  uncertainty: DEFAULT_SIGMA,
});

function ratingOf(ratings, userId) {
  return ratings && ratings[userId] ? ratings[userId] : DEFAULT_RATING;
}

function decaySkillRating(mu, sigma, elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { mu, sigma };
  }
  const effectiveDays = elapsedMs / DAY_MS - DECAY_GRACE_DAYS;
  if (effectiveDays <= 0) {
    return { mu, sigma };
  }
  const factor = Math.pow(0.5, effectiveDays / DECAY_HALF_LIFE_DAYS);
  const decayedMu = DEFAULT_MU + (mu - DEFAULT_MU) * factor;
  const priorVariance = DEFAULT_SIGMA * DEFAULT_SIGMA;
  const variance = sigma * sigma;
  const decayedVariance = priorVariance - (priorVariance - variance) * factor;
  return {
    mu: decayedMu,
    sigma: Math.sqrt(Math.max(decayedVariance, SIGMA_MIN_SQ)),
  };
}

function conservativeRankOf(mu, sigma) {
  return mu - RANK_SIGMA_MULTIPLIER * sigma;
}

// Effective rating at `now`: stored values with inactivity decay applied.
function getEffectiveSkillRating(skillRating, now = Date.now()) {
  const rawMu = skillRating?.mu ?? DEFAULT_MU;
  const rawSigma = skillRating?.sigma ?? DEFAULT_SIGMA;
  const lastRatedAt = Number(skillRating?.lastRatedAt || 0);
  const elapsed = lastRatedAt > 0 ? now - lastRatedAt : 0;
  const { mu, sigma } = decaySkillRating(rawMu, rawSigma, elapsed);
  return {
    mu,
    sigma,
    conservativeRank: conservativeRankOf(mu, sigma),
    lastRatedAt,
    gamesPlayed: skillRating?.gamesPlayed ?? 0,
  };
}

function tierForPercentile(percentile) {
  if (percentile >= 98) return "Master";
  if (percentile >= 90) return "Diamond";
  if (percentile >= 75) return "Platinum";
  if (percentile >= 50) return "Gold";
  if (percentile >= 20) return "Silver";
  return "Bronze";
}

function backfillLockTimestamp(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "object") return Number(value.lockedAt || 0);
  return 0;
}

function isRatingBackfillStorageReady() {
  try {
    return models.SiteSetting?.db?.readyState === 1;
  } catch (err) {
    return false;
  }
}

async function isRatingBackfillLocked(now = Date.now()) {
  // Unit tests that stub the DB out entirely must not block game loops on a
  // buffered query; in production the connection is always ready.
  if (!isRatingBackfillStorageReady()) return false;
  const value = await getSiteSetting(RATING_BACKFILL_LOCK_KEY, null);
  const lockedAt = backfillLockTimestamp(value);
  return lockedAt > 0 && now - lockedAt < RATING_BACKFILL_LOCK_TTL_MS;
}

async function acquireRatingBackfillLock() {
  if (await isRatingBackfillLocked()) {
    throw new Error("A skill rating backfill is already running.");
  }
  await setSiteSetting(
    RATING_BACKFILL_LOCK_KEY,
    { lockedAt: Date.now() },
    null
  );
}

async function releaseRatingBackfillLock() {
  await setSiteSetting(RATING_BACKFILL_LOCK_KEY, null, null);
}

// Returns true when the caller had to wait for a running backfill to finish.
async function waitForRatingBackfillUnlock(options = {}) {
  const pollMs = options.pollMs || RATING_BACKFILL_WAIT_POLL_MS;
  const timeoutMs = options.timeoutMs || RATING_BACKFILL_WAIT_TIMEOUT_MS;
  if (!(await isRatingBackfillLocked())) return false;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    if (!(await isRatingBackfillLocked())) return true;
  }
  throw new Error(
    "Timed out waiting for the skill rating backfill to release its lock."
  );
}

// Build the ranked list of players with a displayed rating from user-like
// objects ({ id, skillRating }). Returns entries sorted best-first, each with
// { userId, mu, sigma, conservativeRank, rank, percentile, tier,
//   gamesPlayed, lastRatedAt }. Ties share a rank and percentile.
function computeStandings(users, now = Date.now()) {
  const entries = [];
  for (const user of users || []) {
    if (!user || !user.skillRating) continue;
    if ((user.skillRating.gamesPlayed ?? 0) < MIN_RATED_GAMES) continue;
    if (user.settings?.hideStatistics) continue;
    const effective = getEffectiveSkillRating(user.skillRating, now);
    entries.push({
      userId: user.id,
      ...effective,
    });
  }
  entries.sort((a, b) => {
    if (b.conservativeRank !== a.conservativeRank) {
      return b.conservativeRank - a.conservativeRank;
    }
    return String(a.userId).localeCompare(String(b.userId));
  });
  const total = entries.length;
  let i = 0;
  while (i < total) {
    let j = i;
    while (
      j + 1 < total &&
      entries[j + 1].conservativeRank === entries[i].conservativeRank
    ) {
      j += 1;
    }
    const rank = i + 1;
    const lowerCount = total - (j + 1);
    const percentile =
      total > 1 ? (lowerCount / (total - 1)) * 100 : 100;
    const tier = tierForPercentile(percentile);
    for (let k = i; k <= j; k += 1) {
      entries[k].rank = rank;
      entries[k].percentile = percentile;
      entries[k].tier = tier;
    }
    i = j + 1;
  }
  return entries;
}

async function getRatedStandings(now = Date.now()) {
  const users = await models.User.find({
    deleted: { $ne: true },
    playedGame: true,
    "settings.hideStatistics": { $ne: true },
    "skillRating.gamesPlayed": { $gte: MIN_RATED_GAMES },
  })
    .select("id skillRating settings.hideStatistics")
    .lean();
  return computeStandings(users, now);
}

function parseObjectField(value) {
  if (value == null) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
      return {};
    }
  }
  return typeof value === "object" ? value : {};
}

function idString(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value.toHexString === "function") return value.toHexString();
  if (typeof value === "object" && value._bsontype === "ObjectId") {
    return String(value);
  }
  if (typeof value === "object" && value.id) return idString(value.id);
  if (typeof value === "object" && value._id) return idString(value._id);
  return String(value);
}

function resolveSetupId(game, options = {}) {
  if (options.setupId) return String(options.setupId);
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
  return idString(raw);
}

// Turn a stored game document (live Mongo doc or archived export record) into
// teams partitioned by faction/alignment, mirroring the format rated games have
// carried since playerAlignmentMap was added.
//
// Returns null when the game cannot be rated as a team contest: missing
// alignment data, a faction split its result (some members won, some lost),
// fewer than two factions, or nobody/everybody won.
function buildContest(game, options = {}) {
  if (!game) return null;
  if (!(game.ranked || game.competitive)) return null;
  if (game.broken || game.hadBots || game.skillRefunded) return null;
  if (game.type && game.type !== "Mafia") return null;

  const playerIdMap = parseObjectField(game.playerIdMap);
  const alignment = parseObjectField(game.playerAlignmentMap);
  const winners = new Set(Array.isArray(game.winners) ? game.winners : []);
  if (game.winnersInfo && Array.isArray(game.winnersInfo.players)) {
    for (const winnerId of game.winnersInfo.players) winners.add(winnerId);
  }
  const userIds = Object.keys(playerIdMap);
  if (userIds.length === 0 || winners.size === 0) return null;

  const order = [];
  const membersByFaction = new Map();
  const winsByFaction = new Map();
  for (const userId of userIds) {
    const faction = alignment[userId];
    if (!faction) return null;
    if (!membersByFaction.has(faction)) {
      order.push(faction);
      membersByFaction.set(faction, []);
      winsByFaction.set(faction, 0);
    }
    membersByFaction.get(faction).push(userId);
    if (winners.has(playerIdMap[userId])) {
      winsByFaction.set(faction, winsByFaction.get(faction) + 1);
    }
  }
  if (order.length < 2) return null;

  const members = [];
  const factions = [];
  const won = [];
  for (const faction of order) {
    const group = membersByFaction.get(faction);
    const wins = winsByFaction.get(faction);
    if (wins !== 0 && wins !== group.length) return null;
    factions.push(faction);
    members.push(group);
    won.push(wins > 0);
  }
  if (!won.some(Boolean) || won.every(Boolean)) return null;

  return {
    gameId: game.id,
    setupId: resolveSetupId(game, options),
    factions,
    members,
    won,
    startTime: Number(game.startTime) || 0,
    endTime: Number(game.endTime) || 0,
  };
}

function contestPriorLogit(contest, prior) {
  if (!prior) return () => 0;
  const k = contest.factions.length;
  const cache = new Map();
  return (a, b) => {
    if (a === b) return 0;
    const key = a * 64 + b;
    if (!cache.has(key)) {
      cache.set(
        key,
        prior.logit(
          contest.setupId,
          contest.factions[a],
          contest.factions[b],
          contest.members[a].length,
          contest.members[b].length
        )
      );
    }
    return cache.get(key);
  };
}

function teamStats(team, config) {
  const n = Math.max(team.length, 1);
  const tauSq = config.dynamicsFactor * config.dynamicsFactor;
  let muSum = 0;
  let varianceSum = 0;
  for (const member of team) {
    muSum += member.rating;
    varianceSum += member.uncertainty * member.uncertainty + tauSq;
  }
  return {
    mu: muSum / n,
    variance: varianceSum / (n * n),
    n,
  };
}

function pairWinProbability(statsA, statsB, priorLogit, config) {
  const omega = Math.sqrt(
    statsA.variance + statsB.variance + 2.0 * config.beta * config.beta
  );
  let z = priorLogit + (statsA.mu - statsB.mu) / omega;
  if (z > 30) z = 30;
  else if (z < -30) z = -30;
  const odds = Math.exp(z);
  return { probability: odds / (1.0 + odds), omega };
}

// Average probability that the winning coalition beats the losing coalition,
// over every winner/loser faction pairing.
function predictTeams(teams, won, priorLogitFn, config) {
  const stats = teams.map((team) => teamStats(team, config));
  let total = 0;
  let count = 0;
  for (let a = 0; a < stats.length; a += 1) {
    if (!won[a]) continue;
    for (let b = 0; b < stats.length; b += 1) {
      if (b === a || won[b]) continue;
      const priorLogit = priorLogitFn ? priorLogitFn(a, b) : 0;
      total += pairWinProbability(stats[a], stats[b], priorLogit, config)
        .probability;
      count += 1;
    }
  }
  return count === 0 ? null : total / count;
}

// Rate any number of factions (teams) against each other. With two teams and
// priorLogitFn = 0 this is the original OpenSkill/AspectSkill update; with
// faction teams and a faction prior it prices setup imbalance in.
function rateTeams(teams, won, priorLogitFn, config) {
  const stats = teams.map((team) => teamStats(team, config));
  const shift = new Array(teams.length).fill(0);
  const shrink = new Array(teams.length).fill(0);

  for (let a = 0; a < stats.length; a += 1) {
    for (let b = 0; b < stats.length; b += 1) {
      if (a === b || won[a] === won[b]) continue;
      const priorLogit = priorLogitFn ? priorLogitFn(a, b) : 0;
      const { probability, omega } = pairWinProbability(
        stats[a],
        stats[b],
        priorLogit,
        config
      );
      const score = won[a] ? 1.0 : 0.0;
      shift[a] += (score - probability) / omega;
      shrink[a] += (probability * (1.0 - probability)) / (omega * omega);
    }
  }

  const tauSq = config.dynamicsFactor * config.dynamicsFactor;
  return teams.map((team, teamIndex) => {
    const n = team.length;
    return team.map((member) => {
      const variance = member.uncertainty * member.uncertainty + tauSq;
      const newVariance = Math.max(
        variance * (1.0 - (variance / (n * n)) * shrink[teamIndex]),
        SIGMA_MIN_SQ
      );
      return new AspectSkillRating(
        member.rating + (variance / n) * shift[teamIndex],
        Math.sqrt(newVariance)
      );
    });
  });
}

function teamRatings(contest, ratings) {
  return contest.members.map((group) =>
    group.map((userId) => {
      const r = ratingOf(ratings, userId);
      return new AspectSkillRating(r.rating, r.uncertainty);
    })
  );
}

function predictContest(contest, ratings, prior, config = DEFAULT_CONFIG) {
  return predictTeams(
    teamRatings(contest, ratings),
    contest.won,
    contestPriorLogit(contest, prior),
    config
  );
}

function rateContest(contest, ratings, prior, config = DEFAULT_CONFIG) {
  const updated = rateTeams(
    teamRatings(contest, ratings),
    contest.won,
    contestPriorLogit(contest, prior),
    config
  );
  const result = {};
  for (let i = 0; i < contest.members.length; i += 1) {
    for (let j = 0; j < contest.members[i].length; j += 1) {
      result[contest.members[i][j]] = updated[i][j];
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Faction prior
// ---------------------------------------------------------------------------

function canonicalPriorOrder(factionA, factionB) {
  if (factionA < factionB) {
    return { factionA, factionB, flipped: false };
  }
  return { factionA: factionB, factionB: factionA, flipped: true };
}

function priorBucketKey(scope, factionA, factionB, setupId, sizeA, sizeB) {
  return `${scope}|${factionA}|${factionB}|${setupId}|${sizeA}|${sizeB}`;
}

class FactionPrior {
  constructor(rows = []) {
    this.counts = new Map();
    for (const row of rows || []) {
      this.insertRow(row);
    }
  }

  insertRow(row) {
    if (!row) return;
    const scope = String(row.scope || "");
    if (!PRIOR_SCOPES.includes(scope)) return;
    const setupId = scope === "setup" ? String(row.setupId || "") : "";
    const sizeA = scope === "size" ? Number(row.sizeA) || 0 : 0;
    const sizeB = scope === "size" ? Number(row.sizeB) || 0 : 0;
    const key = priorBucketKey(
      scope,
      String(row.factionA),
      String(row.factionB),
      setupId,
      sizeA,
      sizeB
    );
    this.counts.set(key, {
      scope,
      factionA: String(row.factionA),
      factionB: String(row.factionB),
      setupId,
      sizeA,
      sizeB,
      wins: Number(row.wins) || 0,
      games: Number(row.games) || 0,
    });
  }

  count(scope, factionA, factionB, setupId = "", sizeA = 0, sizeB = 0) {
    const bucket = this.counts.get(
      priorBucketKey(scope, factionA, factionB, setupId, sizeA, sizeB)
    );
    return bucket || { wins: 0, games: 0 };
  }

  probability(setupId, factionA, factionB, sizeA, sizeB) {
    if (factionA === factionB) return 0.5;
    const ord = canonicalPriorOrder(factionA, factionB);
    const sa = ord.flipped ? sizeB : sizeA;
    const sb = ord.flipped ? sizeA : sizeB;
    const setupKey = setupId || "";

    const globalCount = this.count("global", ord.factionA, ord.factionB);
    const global =
      (globalCount.wins + PRIOR_K_GLOBAL * 0.5) /
      (globalCount.games + PRIOR_K_GLOBAL);
    const sizeCount = this.count(
      "size",
      ord.factionA,
      ord.factionB,
      "",
      sa,
      sb
    );
    const bySize =
      (sizeCount.wins + PRIOR_K_SIZE * global) /
      (sizeCount.games + PRIOR_K_SIZE);
    const setupCount = this.count(
      "setup",
      ord.factionA,
      ord.factionB,
      setupKey
    );
    const p =
      (setupCount.wins + PRIOR_K_SETUP * bySize) /
      (setupCount.games + PRIOR_K_SETUP);
    return ord.flipped ? 1.0 - p : p;
  }

  logit(setupId, factionA, factionB, sizeA, sizeB) {
    const p = Math.max(
      1e-6,
      Math.min(1 - 1e-6, this.probability(setupId, factionA, factionB, sizeA, sizeB))
    );
    return Math.log(p / (1 - p));
  }

  observe(setupId, factionA, factionB, sizeA, sizeB, factionAWon) {
    if (factionA === factionB) return;
    const ord = canonicalPriorOrder(factionA, factionB);
    const sa = ord.flipped ? sizeB : sizeA;
    const sb = ord.flipped ? sizeA : sizeB;
    const inc = factionAWon !== ord.flipped ? 1.0 : 0.0;
    const setupKey = setupId || "";
    const updates = [
      ["global", "", 0, 0],
      ["size", "", sa, sb],
      ["setup", setupKey, 0, 0],
    ];
    for (const [scope, setup, a, b] of updates) {
      const key = priorBucketKey(scope, ord.factionA, ord.factionB, setup, a, b);
      const existing = this.counts.get(key);
      if (existing) {
        existing.wins += inc;
        existing.games += 1;
      } else {
        this.counts.set(key, {
          scope,
          factionA: ord.factionA,
          factionB: ord.factionB,
          setupId: setup,
          sizeA: a,
          sizeB: b,
          wins: inc,
          games: 1,
        });
      }
    }
  }

  applyObservations(observations) {
    for (const observation of observations || []) {
      this.observe(
        observation.setupId,
        observation.factionA,
        observation.factionB,
        observation.sizeA,
        observation.sizeB,
        observation.factionAWon
      );
    }
  }

  rows() {
    return Array.from(this.counts.values(), (row) => ({ ...row }));
  }
}

// One decided faction-vs-faction match-up extracted from a contest.
function buildObservations(contest) {
  const observations = [];
  for (let a = 0; a < contest.factions.length; a += 1) {
    for (let b = a + 1; b < contest.factions.length; b += 1) {
      if (contest.won[a] === contest.won[b]) continue;
      observations.push({
        setupId: contest.setupId,
        factionA: contest.factions[a],
        factionB: contest.factions[b],
        sizeA: contest.members[a].length,
        sizeB: contest.members[b].length,
        factionAWon: contest.won[a],
      });
    }
  }
  return observations;
}

// Bucket increments (per scope) produced by observations, for DB $inc writes.
function priorIncrementsForObservations(observations) {
  const increments = new Map();
  const add = (scope, factionA, factionB, setupId, sizeA, sizeB, win) => {
    const key = priorBucketKey(scope, factionA, factionB, setupId, sizeA, sizeB);
    const existing = increments.get(key);
    if (existing) {
      existing.wins += win;
      existing.games += 1;
    } else {
      increments.set(key, {
        scope,
        factionA,
        factionB,
        setupId,
        sizeA,
        sizeB,
        wins: win,
        games: 1,
      });
    }
  };

  for (const observation of observations || []) {
    const ord = canonicalPriorOrder(observation.factionA, observation.factionB);
    const sa = ord.flipped ? observation.sizeB : observation.sizeA;
    const sb = ord.flipped ? observation.sizeA : observation.sizeB;
    const win = observation.factionAWon !== ord.flipped ? 1 : 0;
    const setupId = observation.setupId || "";
    add("global", ord.factionA, ord.factionB, "", 0, 0, win);
    add("size", ord.factionA, ord.factionB, "", sa, sb, win);
    add("setup", ord.factionA, ord.factionB, setupId, 0, 0, win);
  }
  return Array.from(increments.values());
}

async function loadFactionPrior() {
  const rows = await models.FactionStat.find({}).lean();
  return new FactionPrior(rows);
}

async function applyFactionObservations(observations, sign = 1, options = {}) {
  const increments = priorIncrementsForObservations(observations);
  if (increments.length === 0) return;
  const upsert =
    options.upsert !== undefined ? options.upsert : sign > 0;
  await models.FactionStat.bulkWrite(
    increments.map((row) => ({
      updateOne: {
        filter: {
          scope: row.scope,
          factionA: row.factionA,
          factionB: row.factionB,
          setupId: row.setupId,
          sizeA: row.sizeA,
          sizeB: row.sizeB,
        },
        update: {
          $inc: { wins: sign * row.wins, games: sign * row.games },
        },
        upsert,
      },
    }))
  );
}

async function resolveGameSetupId(game, options = {}) {
  if (options.setupId) return String(options.setupId);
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
  const candidate = idString(raw);
  if (/^[0-9a-fA-F]{24}$/.test(candidate)) {
    const setup = await models.Setup.findById(candidate).select("id").lean();
    if (setup) return String(setup.id);
  }
  return candidate;
}

const DEFAULT_CONFIG = Object.freeze({
  beta: BETA,
  dynamicsFactor: DYNAMICS_FACTOR,
});

// Two-team convenience wrappers, kept for existing callers/tests.
function aspectSkillTwoTeams(winningTeam, losingTeam, config = DEFAULT_CONFIG) {
  if (winningTeam.length === 0 || losingTeam.length === 0) {
    return [[...winningTeam], [...losingTeam]];
  }
  const teams = [winningTeam, losingTeam];
  const updated = rateTeams(teams, [true, false], () => 0, config);
  return updated;
}

function expectedScoreTwoTeams(team1, team2, config = DEFAULT_CONFIG) {
  if (team1.length === 0 || team2.length === 0) {
    return [0.5, 0.5];
  }
  const prob = predictTeams([team1, team2], [true, false], () => 0, config);
  return [prob, 1.0 - prob];
}

async function updateGameRatings(game, options = {}) {
  if (!game) return;
  if (!(game.ranked || game.competitive)) return;
  if (game.skillRefunded) return;
  if (game.hadBots) return;
  if (game.skillRatingChanges && game.skillRatingChanges.length > 0) {
    return;
  }

  const waitedForBackfill = await waitForRatingBackfillUnlock();
  if (waitedForBackfill && game._id) {
    const current = await models.Game.findById(game._id)
      .select("skillRatingChanges skillRefunded")
      .lean();
    if (current) {
      if (current.skillRefunded) return;
      if (
        current.skillRatingChanges &&
        current.skillRatingChanges.length > 0
      ) {
        return;
      }
    }
  }

  const setupId = await resolveGameSetupId(game, options);
  const contest = buildContest(game, { setupId });
  if (!contest) return;

  const allUserIds = [];
  for (const group of contest.members) allUserIds.push(...group);
  const users = await models.User.find({ id: { $in: allUserIds } })
    .select("id skillRating")
    .lean();
  const userMap = new Map(users.map((user) => [user.id, user]));

  const prior = await loadFactionPrior();
  const endTime = Number(game.endTime) || Date.now();
  const config = options.config || DEFAULT_CONFIG;

  const preGame = {};
  for (const userId of allUserIds) {
    const stored = userMap.get(userId)?.skillRating;
    const raw = new AspectSkillRating(
      stored?.mu ?? DEFAULT_MU,
      stored?.sigma ?? DEFAULT_SIGMA
    );
    const lastRatedAt = Number(stored?.lastRatedAt || 0);
    const decayed = decaySkillRating(
      raw.rating,
      raw.uncertainty,
      lastRatedAt > 0 ? endTime - lastRatedAt : 0
    );
    preGame[userId] = new AspectSkillRating(
      decayed.mu ?? raw.rating,
      decayed.sigma ?? raw.uncertainty
    );
  }

  const newRatings = rateContest(contest, preGame, prior, config);
  const ratingChanges = [];
  const userOps = [];
  const historyOps = [];

  for (const userId of allUserIds) {
    const before = preGame[userId];
    const after = newRatings[userId];
    const muDelta = after.rating - before.rating;
    const sigmaDelta = after.uncertainty - before.uncertainty;
    ratingChanges.push({ userId, muDelta, sigmaDelta });
    if (!userMap.has(userId)) continue;

    const conservativeRank = after.getRank();
    userOps.push({
      updateOne: {
        filter: { id: userId },
        update: {
          $set: {
            "skillRating.mu": after.rating,
            "skillRating.sigma": after.uncertainty,
            "skillRating.conservativeRank": conservativeRank,
            "skillRating.lastRatedAt": endTime,
          },
          $inc: { "skillRating.gamesPlayed": 1 },
        },
      },
    });
    historyOps.push({
      updateOne: {
        filter: { userId, gameId: game.id },
        update: {
          $set: {
            userId,
            gameId: game.id,
            endTime,
            mu: after.rating,
            sigma: after.uncertainty,
            conservativeRank,
            muDelta,
            sigmaDelta,
          },
        },
        upsert: true,
      },
    });
  }

  if (userOps.length > 0) await models.User.bulkWrite(userOps);
  if (historyOps.length > 0) {
    await models.SkillRatingHistory.bulkWrite(historyOps);
  }
  const observations = buildObservations(contest);
  await applyFactionObservations(observations, 1);

  await models.Game.updateOne(
    { _id: game._id },
    {
      $set: {
        skillRatingChanges: ratingChanges,
        skillRatingFactionObservations: observations,
      },
    }
  ).exec();
  game.skillRatingChanges = ratingChanges;
  game.skillRatingFactionObservations = observations;
  return ratingChanges;
}

// Rollback is mu-only by design: sigma shrinks multiplicatively, and adding
// an old absolute delta back onto a since-shrunk sigma over-corrects. The
// history snapshot for the refunded game is removed; faction prior counts are
// decremented only when the game recorded the observations it actually added
// (legacy games rated before this system have none and must not be decremented).
// The refunded game ID is persisted independently of Game document retention so
// future archive backfills never re-rate it.
async function recordSkillRatingRefund(gameId) {
  if (!gameId) return;
  await models.SkillRatingRefund.updateOne(
    { gameId },
    { $setOnInsert: { gameId, refundedAt: Date.now() } },
    { upsert: true }
  ).exec();
}

async function refundGameRatings(game) {
  if (!game) return;
  if (game.id) await recordSkillRatingRefund(game.id);
  if (game.skillRefunded) return;
  if (!game.skillRatingChanges || game.skillRatingChanges.length === 0) return;

  const waitedForBackfill = await waitForRatingBackfillUnlock();
  if (waitedForBackfill && game._id) {
    const current = await models.Game.findById(game._id)
      .select(
        "id skillRefunded skillRatingChanges skillRatingFactionObservations"
      )
      .lean();
    if (current) {
      Object.assign(game, current);
      if (game.skillRefunded) return;
      if (
        !game.skillRatingChanges ||
        game.skillRatingChanges.length === 0
      ) {
        return;
      }
    }
  }

  const changeUserIds = game.skillRatingChanges.map((change) => change.userId);
  const users = await models.User.find({ id: { $in: changeUserIds } })
    .select("id skillRating")
    .lean();
  const userMap = new Map(users.map((user) => [user.id, user]));

  if (game.id) {
    await models.SkillRatingHistory.deleteMany({ gameId: game.id });
  }

  // The refunded game may have been a player's most recent rated game, so
  // restore lastRatedAt from the latest remaining history snapshot.
  const latestByUser = new Map();
  if (typeof models.SkillRatingHistory.aggregate === "function") {
    const latestRows = await models.SkillRatingHistory.aggregate([
      { $match: { userId: { $in: changeUserIds } } },
      { $group: { _id: "$userId", lastRatedAt: { $max: "$endTime" } } },
    ]);
    for (const row of latestRows || []) {
      latestByUser.set(row._id, Number(row.lastRatedAt) || 0);
    }
  }

  const bulkOps = [];
  for (const change of game.skillRatingChanges) {
    const user = userMap.get(change.userId);
    if (!user) continue;
    const currentMu = user.skillRating?.mu ?? DEFAULT_MU;
    const currentSigma = user.skillRating?.sigma ?? DEFAULT_SIGMA;
    const newMu = currentMu - change.muDelta;
    const newGamesPlayed = Math.max(
      0,
      (user.skillRating?.gamesPlayed ?? 0) - 1
    );
    bulkOps.push({
      updateOne: {
        filter: { id: change.userId },
        update: {
          $set: {
            "skillRating.mu": newMu,
            "skillRating.conservativeRank": conservativeRankOf(
              newMu,
              currentSigma
            ),
            "skillRating.gamesPlayed": newGamesPlayed,
            "skillRating.lastRatedAt": latestByUser.get(change.userId) || 0,
          },
        },
      },
    });
  }
  if (bulkOps.length > 0) await models.User.bulkWrite(bulkOps);

  const appliedObservations = Array.isArray(game.skillRatingFactionObservations)
    ? game.skillRatingFactionObservations
    : [];
  if (appliedObservations.length > 0) {
    await applyFactionObservations(appliedObservations, -1, { upsert: false });
  }

  await models.Game.updateOne(
    { _id: game._id },
    { $set: { skillRefunded: true } }
  ).exec();
  game.skillRefunded = true;
}

// Legacy helper retained for callers/tests that pass a raw rank value plus a
// sorted list of ranks. Matches the percentile boundaries used by
// computeStandings.
function getTier(rank, sortedRanks) {
  if (!sortedRanks || sortedRanks.length === 0) return "Unranked";

  let lo = 0;
  let hi = sortedRanks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedRanks[mid] < rank) lo = mid + 1;
    else hi = mid;
  }
  let index = lo;
  const tolerance = 1e-9;
  let found = false;
  if (lo < sortedRanks.length && Math.abs(sortedRanks[lo] - rank) < tolerance) {
    found = true;
    index = lo;
  } else if (lo > 0 && Math.abs(sortedRanks[lo - 1] - rank) < tolerance) {
    found = true;
    index = lo - 1;
  }
  if (!found) return "Unranked";

  const percentile =
    sortedRanks.length > 1 ? (index / (sortedRanks.length - 1)) * 100 : 100;
  return tierForPercentile(percentile);
}

module.exports = {
  DEFAULT_MU,
  DEFAULT_SIGMA,
  MIN_RATED_GAMES,
  RATING_EPOCH,
  BETA,
  DYNAMICS_FACTOR,
  RANK_SIGMA_MULTIPLIER,
  DECAY_GRACE_DAYS,
  DECAY_HALF_LIFE_DAYS,
  PRIOR_K_SETUP,
  PRIOR_K_SIZE,
  PRIOR_K_GLOBAL,
  DEFAULT_CONFIG,
  AspectSkillRating,
  FactionPrior,
  decaySkillRating,
  conservativeRankOf,
  getEffectiveSkillRating,
  computeStandings,
  getRatedStandings,
  RATING_BACKFILL_LOCK_KEY,
  isRatingBackfillLocked,
  acquireRatingBackfillLock,
  releaseRatingBackfillLock,
  waitForRatingBackfillUnlock,
  recordSkillRatingRefund,
  buildContest,
  buildObservations,
  priorIncrementsForObservations,
  predictTeams,
  rateTeams,
  predictContest,
  rateContest,
  aspectSkillTwoTeams,
  expectedScoreTwoTeams,
  updateGameRatings,
  refundGameRatings,
  getTier,
  tierForPercentile,
  loadFactionPrior,
  applyFactionObservations,
  resolveGameSetupId,
};
