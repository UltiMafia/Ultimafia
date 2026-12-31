const chai = require("chai");
const should = chai.should();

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

describe("modules/skillRating - persistence", function () {
  const originals = {};
  let rec;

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
      deletedUsers: [],
    };
    originals.UserFind = models.User.find;
    originals.UserBulkWrite = models.User.bulkWrite;
    originals.FactionFind = models.FactionStat.find;
    originals.FactionBulkWrite = models.FactionStat.bulkWrite;
    originals.HistoryBulkWrite = models.SkillRatingHistory.bulkWrite;
    originals.HistoryDeleteMany = models.SkillRatingHistory.deleteMany;
    originals.GameUpdateOne = models.Game.updateOne;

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
    models.Game.updateOne = (filter, update) => {
      rec.gameUpdates.push({ filter, update });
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
    models.Game.updateOne = originals.GameUpdateOne;
  });

  it("rates a game by faction, updates users, writes history and faction stats", async function () {
    const game = makeGame();
    const changes = await skillRating.updateGameRatings(game, { setupId: "setup1" });
    changes.should.have.lengthOf(4);
    game.skillRatingChanges.should.have.lengthOf(4);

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

    rec.gameUpdates.should.have.lengthOf(1);
    rec.gameUpdates[0].update.$set.skillRatingChanges.should.have.lengthOf(4);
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

  it("refunds mu and reverses faction stats and history", async function () {
    rec.users = rec.users.map((u) => ({
      ...u,
      skillRating: { ...u.skillRating, gamesPlayed: 10 },
    }));
    const game = makeGame({
      id: "game-refund",
      skillRatingChanges: [
        { userId: "u1", muDelta: 1.5, sigmaDelta: -0.1 },
        { userId: "u2", muDelta: 1.5, sigmaDelta: -0.1 },
        { userId: "u3", muDelta: -0.75, sigmaDelta: -0.05 },
        { userId: "u4", muDelta: -0.75, sigmaDelta: -0.05 },
      ],
    });
    await skillRating.refundGameRatings(game);

    game.skillRefunded.should.equal(true);
    rec.userBulk.should.have.lengthOf(4);
    const u1op = rec.userBulk.find((op) => op.updateOne.filter.id === "u1");
    u1op.updateOne.update.$set["skillRating.mu"].should.be.closeTo(23.5, 1e-9);
    u1op.updateOne.update.$set["skillRating.gamesPlayed"].should.equal(9);
    rec.factionBulk.should.have.lengthOf(3);
    rec.factionBulk[0].updateOne.update.$inc.wins.should.equal(-1);
    rec.factionBulk[0].updateOne.update.$inc.games.should.equal(-1);
    rec.historyDeletes.should.deep.equal([{ gameId: "game-refund" }]);
    rec.gameUpdates[0].update.$set.skillRefunded.should.equal(true);
  });

  it("does nothing when refunding a game that was never rated", async function () {
    const game = makeGame({ skillRatingChanges: [] });
    await skillRating.refundGameRatings(game);
    rec.userBulk.should.have.lengthOf(0);
    rec.gameUpdates.should.have.lengthOf(0);
  });
});
