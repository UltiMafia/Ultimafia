require("dotenv").config();
const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const db = require("../db/db");
const models = require("../db/models");
const { RATING_EPOCH } = require("../modules/skillRating");
const {
  backfillSkillRatings,
  sortReplayRecords,
} = require("../migrations/backfillSkillRatings");

describe("migrations/backfillSkillRatings", function () {
  this.timeout(20000);
  let tmpDir;
  let archivePath;

  before(async function () {
    await db.promise;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "um-rating-archive-"));
    archivePath = path.join(tmpDir, "archive.jsonl");
    const playerIdMap = { "bf-u1": "p1", "bf-u2": "p2", "bf-u3": "p3", "bf-u4": "p4" };
    const alignment = { "bf-u1": "Mafia", "bf-u2": "Mafia", "bf-u3": "Village", "bf-u4": "Village" };
    const lines = [
      {
        id: "bf-game-1",
        type: "Mafia",
        startTime: RATING_EPOCH + 1000,
        endTime: RATING_EPOCH + 61_000,
        ranked: true,
        competitive: false,
        setupId: "bf-setup",
        playerIdMap,
        playerAlignmentMap: alignment,
        winners: ["p1", "p2"],
        players: ["p1", "p2", "p3", "p4"],
      },
      {
        id: "bf-game-2",
        type: "Mafia",
        startTime: RATING_EPOCH + 120_000,
        endTime: RATING_EPOCH + 180_000,
        ranked: false,
        competitive: true,
        setupId: "bf-setup",
        playerIdMap,
        playerAlignmentMap: alignment,
        winners: ["p3", "p4"],
        players: ["p1", "p2", "p3", "p4"],
      },
      {
        // Split faction outcome: must be skipped.
        id: "bf-game-split",
        type: "Mafia",
        startTime: RATING_EPOCH + 240_000,
        endTime: RATING_EPOCH + 300_000,
        ranked: true,
        setupId: "bf-setup",
        playerIdMap,
        playerAlignmentMap: alignment,
        winners: ["p1", "p3"],
        players: ["p1", "p2", "p3", "p4"],
      },
      {
        // Before the rating epoch: ignored.
        id: "bf-game-old",
        type: "Mafia",
        startTime: RATING_EPOCH - 1000,
        endTime: RATING_EPOCH - 1000 + 60_000,
        ranked: true,
        setupId: "bf-setup",
        playerIdMap,
        playerAlignmentMap: alignment,
        winners: ["p1", "p2"],
        players: ["p1", "p2", "p3", "p4"],
      },
      {
        // Refund flag supplied by input: must stay excluded and persisted.
        id: "bf-game-archive-refunded",
        type: "Mafia",
        startTime: RATING_EPOCH + 360_000,
        endTime: RATING_EPOCH + 420_000,
        ranked: true,
        setupId: "bf-setup",
        playerIdMap,
        playerAlignmentMap: alignment,
        winners: ["p1", "p2"],
        players: ["p1", "p2", "p3", "p4"],
        skillRefunded: true,
      },
    ];
    fs.writeFileSync(archivePath, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  });

  beforeEach(async function () {
    for (const id of ["bf-u1", "bf-u2", "bf-u3", "bf-u4"]) {
      await models.User.create({
        id,
        name: id,
        deleted: false,
        playedGame: true,
        skillRating: { mu: 25, sigma: 25 / 3, gamesPlayed: 0, lastRatedAt: 0 },
      });
    }
    await models.Game.create({
      id: "bf-game-1",
      type: "Mafia",
      ranked: true,
      startTime: RATING_EPOCH + 1000,
      endTime: RATING_EPOCH + 61_000,
      skillRatingChanges: [{ userId: "stale", muDelta: 99, sigmaDelta: 0 }],
    });
    await models.Game.create({
      id: "bf-stale-game",
      type: "Mafia",
      ranked: true,
      startTime: 1,
      skillRatingChanges: [{ userId: "stale", muDelta: 99, sigmaDelta: 0 }],
    });
    await models.SkillRatingRefund.deleteMany({});
    await models.SiteSetting.deleteMany({ key: "skillRatingBackfill" });
  });

  afterEach(async function () {
    await models.User.deleteMany({ id: /^bf-u/ });
    await models.Game.deleteMany({ id: /^bf-/ });
    await models.SkillRatingHistory.deleteMany({});
    await models.FactionStat.deleteMany({});
    await models.SkillRatingRefund.deleteMany({});
    await models.SiteSetting.deleteMany({ key: "skillRatingBackfill" });
  });

  after(function () {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("replays the archive into users, history, faction stats and game deltas", async function () {
    // Dry run leaves storage untouched and does not take the backfill lock.
    const dry = await backfillSkillRatings({ archive: archivePath, dryRun: true, log: () => {} });
    expect(dry.ratedGames).to.equal(2);
    expect(dry.skippedGames).to.equal(1);
    expect(dry.players).to.equal(4);
    expect(await models.SkillRatingHistory.countDocuments({})).to.equal(0);
    expect((await models.User.findOne({ id: "bf-u1" })).skillRating.gamesPlayed).to.equal(0);
    expect(await models.SiteSetting.findOne({ key: "skillRatingBackfill" }).lean()).to.equal(null);

    const result = await backfillSkillRatings({ archive: archivePath, dryRun: false, log: () => {} });
    expect(result.ratedGames).to.equal(2);
    expect(result.skippedGames).to.equal(1);
    expect(result.players).to.equal(4);
    expect(result.historyPoints).to.equal(8);
    expect(result.factionRows).to.equal(3); // global, size, setup
    expect(result.gamesWithChanges).to.equal(1);
    expect(result.persistedRefunds).to.equal(1);
    // Lock must be released after the write completes.
    const lock = await models.SiteSetting.findOne({ key: "skillRatingBackfill" }).lean();
    expect(lock.value).to.equal(null);

    for (const id of ["bf-u1", "bf-u2", "bf-u3", "bf-u4"]) {
      const user = await models.User.findOne({ id }).lean();
      expect(user.skillRating.gamesPlayed).to.equal(2);
      expect(user.skillRating.lastRatedAt).to.equal(RATING_EPOCH + 180_000);
    }
    // Two games with opposite winners: Mafia won one, Village won one.
    const history = await models.SkillRatingHistory.find({ userId: "bf-u1" }).sort({ endTime: 1 }).lean();
    expect(history).to.have.lengthOf(2);
    expect(history[0].mu).to.be.above(25);
    expect(history[1].mu).to.be.below(history[0].mu);
    expect(history[1].gameId).to.equal("bf-game-2");

    const stats = await models.FactionStat.find({}).lean();
    expect(stats.map((row) => row.scope).sort()).to.deep.equal(["global", "setup", "size"]);
    const global = stats.find((row) => row.scope === "global");
    expect(global.games).to.equal(2);
    expect(global.wins).to.equal(1); // Mafia won one, Village won one

    const updatedGame = await models.Game.findOne({ id: "bf-game-1" }).lean();
    expect(updatedGame.skillRatingChanges).to.have.lengthOf(4);
    expect(updatedGame.skillRatingFactionObservations).to.have.lengthOf(1);
    expect(updatedGame.skillRatingFactionObservations[0].factionA).to.equal("Mafia");
    const staleGame = await models.Game.findOne({ id: "bf-stale-game" }).lean();
    expect(staleGame.skillRatingChanges).to.deep.equal([]);
    expect(staleGame.skillRatingFactionObservations).to.deep.equal([]);
    const refund = await models.SkillRatingRefund.findOne({ gameId: "bf-game-archive-refunded" }).lean();
    expect(refund).to.not.equal(null);
  });

  it("replays archived games without inactivity decay across long gaps", async function () {
    const gapArchive = path.join(tmpDir, "gap-archive.jsonl");
    const playerIdMap = { "bf-u1": "p1", "bf-u2": "p2", "bf-u3": "p3", "bf-u4": "p4" };
    const alignment = { "bf-u1": "Mafia", "bf-u2": "Mafia", "bf-u3": "Village", "bf-u4": "Village" };
    const year = 365 * 24 * 60 * 60 * 1000;
    const records = [
      {
        id: "bf-gap-1",
        type: "Mafia",
        startTime: RATING_EPOCH + 1000,
        endTime: RATING_EPOCH + 61_000,
        ranked: true,
        competitive: false,
        setupId: "bf-setup",
        playerIdMap,
        playerAlignmentMap: alignment,
        winners: ["p1", "p2"],
        players: ["p1", "p2", "p3", "p4"],
      },
      {
        id: "bf-gap-2",
        type: "Mafia",
        startTime: RATING_EPOCH + year,
        endTime: RATING_EPOCH + year + 61_000,
        ranked: true,
        competitive: false,
        setupId: "bf-setup",
        playerIdMap,
        playerAlignmentMap: alignment,
        winners: ["p1", "p2"],
        players: ["p1", "p2", "p3", "p4"],
      },
    ];
    fs.writeFileSync(gapArchive, records.map((r) => JSON.stringify(r)).join("\n") + "\n");

    const result = await backfillSkillRatings({ archive: gapArchive, log: () => {} });
    expect(result.ratedGames).to.equal(2);
    const history = await models.SkillRatingHistory.find({ userId: "bf-u1" })
      .sort({ endTime: 1 })
      .lean();
    expect(history).to.have.lengthOf(2);
    expect(history[1].mu).to.be.above(history[0].mu);
    const longGapUser = await models.User.findOne({ id: "bf-u1" }).lean();
    expect(longGapUser.skillRating.mu).to.be.closeTo(history[1].mu, 1e-9);
    expect(longGapUser.skillRating.lastRatedAt).to.equal(RATING_EPOCH + year + 61_000);

    // With no inactivity decay, the same two games played back-to-back must end
    // at the exact same rating as the year-apart replay above.
    const shortArchive = path.join(tmpDir, "short-gap-archive.jsonl");
    const shortRecords = [
      records[0],
      { ...records[1], startTime: RATING_EPOCH + 120_000, endTime: RATING_EPOCH + 180_000 },
    ];
    fs.writeFileSync(shortArchive, shortRecords.map((r) => JSON.stringify(r)).join("\n") + "\n");
    await backfillSkillRatings({ archive: shortArchive, log: () => {} });
    const shortGapUser = await models.User.findOne({ id: "bf-u1" }).lean();
    expect(shortGapUser.skillRating.mu).to.be.closeTo(longGapUser.skillRating.mu, 1e-12);
  });

  it("keeps a game refunded even after its MongoDB record expires", async function () {
    await models.SkillRatingRefund.create({ gameId: "bf-game-1" });
    await models.Game.deleteOne({ id: "bf-game-1" });

    const result = await backfillSkillRatings({ archive: archivePath, dryRun: false, log: () => {} });
    expect(result.ratedGames).to.equal(1); // only bf-game-2
    expect(result.gamesWithChanges).to.equal(0);
    expect(await models.SkillRatingHistory.countDocuments({ gameId: "bf-game-1" })).to.equal(0);
    expect(await models.SkillRatingRefund.findOne({ gameId: "bf-game-1" }).lean()).to.not.equal(null);
  });

  it("refuses to reset ratings when the archive export is empty", async function () {
    const emptyArchive = path.join(tmpDir, "empty-archive.jsonl");
    fs.writeFileSync(emptyArchive, "");
    await models.User.updateOne(
      { id: "bf-u1" },
      { $set: { "skillRating.mu": 31, "skillRating.gamesPlayed": 7 } }
    );

    let error = null;
    try {
      await backfillSkillRatings({ archive: emptyArchive, log: () => {} });
    } catch (err) {
      error = err;
    }
    expect(error).to.be.instanceOf(Error);
    expect(error.message).to.match(/no rated games/i);
    const user = await models.User.findOne({ id: "bf-u1" }).lean();
    expect(user.skillRating.mu).to.equal(31);
    expect(user.skillRating.gamesPlayed).to.equal(7);
    expect(await models.SkillRatingHistory.countDocuments({})).to.equal(0);
  });

  it("requires a valid archive argument in the no-decay migration wrapper", function () {
    const script = path.join(__dirname, "../migrations/recalculateSkillRatingsNoDecay.js");
    const missing = spawnSync(process.execPath, [script], {
      encoding: "utf8",
      env: process.env,
    });
    expect(missing.status).to.equal(1);
    expect(missing.stderr).to.include("Missing --archive");

    const dangling = spawnSync(process.execPath, [script, "--archive", "--dry-run"], {
      encoding: "utf8",
      env: process.env,
    });
    expect(dangling.status).to.equal(1);
    expect(dangling.stderr).to.include("--archive requires a file path");
  });

  it("orders overlapping games by completion time with deterministic ties", function () {
    const ordered = sortReplayRecords([
      { id: "early-start-late-end", startTime: 100, endTime: 400 },
      { id: "later-start-early-end", startTime: 200, endTime: 300 },
      { id: "tie-start-50", startTime: 50, endTime: 300 },
      { id: "tie-start-200", startTime: 200, endTime: 300 },
    ]);
    expect(ordered.map((record) => record.id)).to.deep.equal([
      "tie-start-50",
      "later-start-early-end",
      "tie-start-200",
      "early-start-late-end",
    ]);
  });
});
