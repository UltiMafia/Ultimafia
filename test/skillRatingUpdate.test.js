const chai = require("chai");
const should = chai.should();

const db = require("../db/db");
const models = require("../db/models");
const skillRating = require("../modules/skillRating");

function makeQuery(value) {
  return {
    select: () => ({ lean: async () => value }),
    lean: async () => value,
  };
}

function makeGame(overrides = {}) {
  return {
    _id: "gameOid",
    id: "game1",
    type: "Mafia",
    ranked: true,
    competitive: false,
    startTime: 1_800_000_000_000,
    endTime: 1_800_000_600_000,
    setupId: "setup1",
    playerIdMap: JSON.stringify({ u1: "p1", u2: "p2", u3: "p3", u4: "p4" }),
    playerAlignmentMap: JSON.stringify({
      u1: "Mafia",
      u2: "Mafia",
      u3: "Village",
      u4: "Village",
    }),
    winners: ["p1", "p2"],
    players: ["p1", "p2", "p3", "p4"],
    skillRatingChanges: [],
    ...overrides,
  };
}

const SAMPLE_OBSERVATION = {
  setupId: "setup1",
  factionA: "Mafia",
  factionB: "Village",
  sizeA: 2,
  sizeB: 2,
  factionAWon: true,
};

describe("modules/skillRating - persistence", function () {
  const originals = {};
  let rec;

  before(async function () {
    await db.promise;
  });

  beforeEach(function () {
    rec = {
      users: [
        { id: "u1", skillRating: { mu: 25, sigma: 25 / 3, gamesPlayed: 0, lastRatedAt: 0 } },
        { id: "u2", skillRating: { mu: 25, sigma: 25 / 3, gamesPlayed: 0, lastRatedAt: 0 } },
        { id: "u3", skillRating: { mu: 25, sigma: 25 / 3, gamesPlayed: 0, lastRatedAt: 0 } },
        { id: "u4", skillRating: { mu: 25, sigma: 25 / 3, gamesPlayed: 0, lastRatedAt: 0 } },
      ],
      userBulk: [],
      factionBulk: [],
      historyBulk: [],
      gameUpdates: [],
      historyDeletes: [],
      factionRows: [],
      refundOps: [],
      latestHistory: [],
      freshGame: null,
      findGameByIdCalls: 0,
      siteSettingReads: 0,
      siteSettingSequence: null,
    };
    originals.UserFind = models.User.find;
    originals.UserBulkWrite = models.User.bulkWrite;
    originals.FactionFind = models.FactionStat.find;
    originals.FactionBulkWrite = models.FactionStat.bulkWrite;
    originals.HistoryBulkWrite = models.SkillRatingHistory.bulkWrite;
    originals.HistoryDeleteMany = models.SkillRatingHistory.deleteMany;
    originals.HistoryAggregate = models.SkillRatingHistory.aggregate;
    originals.GameUpdateOne = models.Game.updateOne;
    originals.GameFindById = models.Game.findById;
    originals.SiteSettingFindOne = models.SiteSetting.findOne;
    originals.RefundUpdateOne = models.SkillRatingRefund.updateOne;

    models.User.find = () => makeQuery(rec.users);
    models.User.bulkWrite = async (ops) => {
      rec.userBulk.push(...ops);
      return {};
    };
    models.FactionStat.find = () => makeQuery(rec.factionRows);
    models.FactionStat.bulkWrite = async (ops) => {
      rec.factionBulk.push(...ops);
      return {};
    };
    models.SkillRatingHistory.bulkWrite = async (ops) => {
      rec.historyBulk.push(...ops);
      return {};
    };
    models.SkillRatingHistory.deleteMany = async (filter) => {
      rec.historyDeletes.push(filter);
      return {};
    };
    models.SkillRatingHistory.aggregate = async () => rec.latestHistory;
    models.Game.updateOne = (filter, update) => {
      rec.gameUpdates.push({ filter, update });
      return { exec: async () => ({}) };
    };
    models.Game.findById = () => {
      rec.findGameByIdCalls += 1;
      return makeQuery(rec.freshGame);
    };
    models.SiteSetting.findOne = () => {
      const value = rec.siteSettingSequence
        ? rec.siteSettingSequence[Math.min(rec.siteSettingReads, rec.siteSettingSequence.length - 1)]
        : null;
      rec.siteSettingReads += 1;
      return makeQuery(value);
    };
    models.SkillRatingRefund.updateOne = (filter, update, options) => {
      rec.refundOps.push({ filter, update, options });
      return { exec: async () => ({}) };
    };
  });

  afterEach(function () {
    models.User.find = originals.UserFind;
    models.User.bulkWrite = originals.UserBulkWrite;
    models.FactionStat.find = originals.FactionFind;
    models.FactionStat.bulkWrite = originals.FactionBulkWrite;
    models.SkillRatingHistory.bulkWrite = originals.HistoryBulkWrite;
    models.SkillRatingHistory.deleteMany = originals.HistoryDeleteMany;
    models.SkillRatingHistory.aggregate = originals.HistoryAggregate;
    models.Game.updateOne = originals.GameUpdateOne;
    models.Game.findById = originals.GameFindById;
    models.SiteSetting.findOne = originals.SiteSettingFindOne;
    models.SkillRatingRefund.updateOne = originals.RefundUpdateOne;
  });

  it("rates a game by faction, updates users, writes history and faction stats", async function () {
    const game = makeGame();
    const changes = await skillRating.updateGameRatings(game, { setupId: "setup1" });
    changes.should.have.lengthOf(4);
    game.skillRatingChanges.should.have.lengthOf(4);
    game.skillRatingFactionObservations.should.deep.equal([SAMPLE_OBSERVATION]);

    const byUser = Object.fromEntries(changes.map((c) => [c.userId, c]));
    byUser.u1.muDelta.should.be.above(0);
    byUser.u2.muDelta.should.be.above(0);
    byUser.u3.muDelta.should.be.below(0);
    byUser.u4.muDelta.should.be.below(0);
    // Both Mafia members receive the same update, as do both villagers.
    byUser.u1.muDelta.should.be.closeTo(byUser.u2.muDelta, 1e-12);
    byUser.u3.muDelta.should.be.closeTo(byUser.u4.muDelta, 1e-12);

    rec.userBulk.should.have.lengthOf(4);
    for (const op of rec.userBulk) {
      const set = op.updateOne.update.$set;
      set["skillRating.lastRatedAt"].should.equal(game.endTime);
      set["skillRating.conservativeRank"].should.be.closeTo(
        set["skillRating.mu"] - 0.5 * set["skillRating.sigma"],
        1e-9
      );
      op.updateOne.update.$inc["skillRating.gamesPlayed"].should.equal(1);
    }

    rec.historyBulk.should.have.lengthOf(4);
    rec.historyBulk[0].updateOne.update.$set.gameId.should.equal("game1");
    rec.historyBulk[0].updateOne.filter.should.deep.equal({
      userId: "u1",
      gameId: "game1",
    });

    rec.factionBulk.map((op) => op.updateOne.filter.scope).sort().should.deep.equal([
      "global",
      "setup",
      "size",
    ]);
    const global = rec.factionBulk.find(
      (op) => op.updateOne.filter.scope === "global"
    );
    global.updateOne.filter.factionA.should.equal("Mafia");
    global.updateOne.filter.factionB.should.equal("Village");
    global.updateOne.update.$inc.should.deep.equal({ wins: 1, games: 1 });
    global.updateOne.upsert.should.equal(true);

    rec.gameUpdates.should.have.lengthOf(1);
    rec.gameUpdates[0].update.$set.skillRatingChanges.should.have.lengthOf(4);
    rec.gameUpdates[0].update.$set.skillRatingFactionObservations.should.deep.equal([
      SAMPLE_OBSERVATION,
    ]);
  });

  it("does not decay stored ratings for inactive players before applying a game", async function () {
    const now = Date.now();
    const farPast = now - 365 * 24 * 3600 * 1000;
    const seededUsers = (lastRatedAt) => [
      { id: "u1", skillRating: { mu: 35, sigma: 5, gamesPlayed: 20, lastRatedAt } },
      { id: "u2", skillRating: { mu: 35, sigma: 5, gamesPlayed: 20, lastRatedAt } },
      { id: "u3", skillRating: { mu: 25, sigma: 25 / 3, gamesPlayed: 20, lastRatedAt } },
      { id: "u4", skillRating: { mu: 25, sigma: 25 / 3, gamesPlayed: 20, lastRatedAt } },
    ];
    const gameAt = (id) =>
      makeGame({ id, startTime: now - 600_000, endTime: now });

    rec.users = seededUsers(farPast);
    await skillRating.updateGameRatings(gameAt("inactive-game"), {
      setupId: "setup1",
    });
    const inactiveMu = rec.userBulk.find(
      (op) => op.updateOne.filter.id === "u1"
    ).updateOne.update.$set["skillRating.mu"];
    const inactiveDelta = rec.historyBulk.find(
      (op) => op.updateOne.filter.userId === "u1"
    ).updateOne.update.$set.muDelta;
    inactiveDelta.should.be.above(0);

    rec.userBulk = [];
    rec.historyBulk = [];
    rec.factionBulk = [];
    rec.gameUpdates = [];
    rec.users = seededUsers(now);
    await skillRating.updateGameRatings(gameAt("active-game"), {
      setupId: "setup1",
    });
    const activeMu = rec.userBulk.find(
      (op) => op.updateOne.filter.id === "u1"
    ).updateOne.update.$set["skillRating.mu"];
    const activeDelta = rec.historyBulk.find(
      (op) => op.updateOne.filter.userId === "u1"
    ).updateOne.update.$set.muDelta;

    inactiveMu.should.be.closeTo(activeMu, 1e-12);
    inactiveDelta.should.be.closeTo(activeDelta, 1e-12);
  });

  it("is idempotent for a game that already has rating changes", async function () {
    const game = makeGame({ skillRatingChanges: [{ userId: "u1", muDelta: 1, sigmaDelta: -0.1 }] });
    const result = await skillRating.updateGameRatings(game, { setupId: "setup1" });
    should.equal(result, undefined);
    rec.userBulk.should.have.lengthOf(0);
    rec.historyBulk.should.have.lengthOf(0);
    rec.factionBulk.should.have.lengthOf(0);
  });

  it("skips bot, refunded, broken and non-faction games", async function () {
    for (const overrides of [
      { hadBots: true },
      { skillRefunded: true },
      { broken: true },
      { winners: ["p1", "p3"] },
      { type: "Jotto" },
    ]) {
      const game = makeGame(overrides);
      const result = await skillRating.updateGameRatings(game, { setupId: "setup1" });
      should.equal(result, undefined);
    }
    rec.userBulk.should.have.lengthOf(0);
    rec.historyBulk.should.have.lengthOf(0);
  });

  it("waits for an active backfill lock and re-checks whether the game was already replayed", async function () {
    rec.siteSettingSequence = [
      { value: { lockedAt: Date.now() } },
      { value: null },
    ];
    rec.freshGame = {
      skillRatingChanges: [{ userId: "u1", muDelta: 1, sigmaDelta: -0.1 }],
      skillRefunded: false,
    };
    const game = makeGame();
    const result = await skillRating.updateGameRatings(game, { setupId: "setup1" });
    should.equal(result, undefined);
    rec.siteSettingReads.should.be.above(1);
    rec.findGameByIdCalls.should.equal(1);
    rec.userBulk.should.have.lengthOf(0);
    rec.factionBulk.should.have.lengthOf(0);
  });

  it("refunds mu, reverses recorded faction stats, restores the activity date and persists the refund", async function () {
    rec.users = rec.users.map((u) => ({
      ...u,
      skillRating: { ...u.skillRating, gamesPlayed: 10 },
    }));
    rec.latestHistory = [
      { _id: "u1", lastRatedAt: 12345 },
      { _id: "u3", lastRatedAt: 67890 },
    ];
    const game = makeGame({
      id: "game-refund",
      skillRatingChanges: [
        { userId: "u1", muDelta: 1.5, sigmaDelta: -0.1 },
        { userId: "u2", muDelta: 1.5, sigmaDelta: -0.1 },
        { userId: "u3", muDelta: -0.75, sigmaDelta: -0.05 },
        { userId: "u4", muDelta: -0.75, sigmaDelta: -0.05 },
      ],
      skillRatingFactionObservations: [SAMPLE_OBSERVATION],
    });
    await skillRating.refundGameRatings(game);

    game.skillRefunded.should.equal(true);
    rec.userBulk.should.have.lengthOf(4);
    const u1op = rec.userBulk.find((op) => op.updateOne.filter.id === "u1");
    u1op.updateOne.update.$set["skillRating.mu"].should.be.closeTo(23.5, 1e-9);
    u1op.updateOne.update.$set["skillRating.gamesPlayed"].should.equal(9);
    u1op.updateOne.update.$set["skillRating.lastRatedAt"].should.equal(12345);
    const u2op = rec.userBulk.find((op) => op.updateOne.filter.id === "u2");
    u2op.updateOne.update.$set["skillRating.lastRatedAt"].should.equal(0);
    const u3op = rec.userBulk.find((op) => op.updateOne.filter.id === "u3");
    u3op.updateOne.update.$set["skillRating.lastRatedAt"].should.equal(67890);

    rec.factionBulk.should.have.lengthOf(3);
    rec.factionBulk[0].updateOne.update.$inc.wins.should.equal(-1);
    rec.factionBulk[0].updateOne.update.$inc.games.should.equal(-1);
    rec.factionBulk[0].updateOne.upsert.should.equal(false);
    rec.historyDeletes.should.deep.equal([{ gameId: "game-refund" }]);
    rec.gameUpdates[0].update.$set.skillRefunded.should.equal(true);
    rec.refundOps.should.have.lengthOf(1);
    rec.refundOps[0].filter.should.deep.equal({ gameId: "game-refund" });
    rec.refundOps[0].options.upsert.should.equal(true);
  });

  it("does not decrement faction stats for legacy games without recorded observations", async function () {
    const game = makeGame({
      id: "legacy-game",
      skillRatingChanges: [
        { userId: "u1", muDelta: 1.5, sigmaDelta: -0.1 },
        { userId: "u3", muDelta: -0.75, sigmaDelta: -0.05 },
      ],
    });
    await skillRating.refundGameRatings(game);
    game.skillRefunded.should.equal(true);
    rec.factionBulk.should.have.lengthOf(0);
    rec.userBulk.should.have.lengthOf(2);
    rec.refundOps.should.have.lengthOf(1);
  });

  it("records the refund even when the game was never rated", async function () {
    const game = makeGame({ id: "unrated-game", skillRatingChanges: [] });
    await skillRating.refundGameRatings(game);
    rec.userBulk.should.have.lengthOf(0);
    rec.gameUpdates.should.have.lengthOf(0);
    rec.factionBulk.should.have.lengthOf(0);
    rec.refundOps.should.have.lengthOf(1);
    rec.refundOps[0].filter.should.deep.equal({ gameId: "unrated-game" });
  });
});
