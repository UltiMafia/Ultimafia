const { expect } = require("chai");
const db = require("../db/db");
const redis = require("../modules/redis");
const models = require("../db/models");
const constants = require("../data/constants");
const { MIN_RATED_GAMES } = require("../modules/skillRating");

describe("Guest leaderboard eligibility", function () {
  this.timeout(20000);
  let guestId;

  before(async function () {
    await db.promise;
    await redis.client.flushdbAsync();
    guestId = `guest-board-${Date.now()}`;
    await models.User.create({
      id: guestId,
      name: `BoardGuest${Math.floor(1000 + Math.random() * 9000)}`,
      guest: true,
      deleted: false,
      playedGame: true,
      karma: 987654321,
      stats: { Mafia: { all: { wins: { count: 5, total: 10 } } } },
      skillRating: { mu: 35, sigma: 2, gamesPlayed: MIN_RATED_GAMES, conservativeRank: 34 },
    });
  });

  after(async function () {
    await models.User.deleteOne({ id: guestId });
    await redis.client.delAsync("leaderboard:karma");
  });

  it("keeps guest accounts in the public karma leaderboard query", async function () {
    const board = await redis.getLeaderBoardStat("karma");
    expect(board.some((row) => row.id === guestId)).to.equal(true);
  });

  it("keeps rated guest accounts on the Hall of Fame rating board", async function () {
    const hallOfFame = require("../modules/hallOfFame");
    const result = await hallOfFame.getLeaderboard({
      category: "skillRating",
      page: 1,
      pageSize: 100,
    });
    expect(result.users.some((row) => row.userId === guestId)).to.equal(true);
  });
});
