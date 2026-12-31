require("dotenv").config();
const { expect } = require("chai");
const db = require("../db/db");
const models = require("../db/models");
const redis = require("../modules/redis");
const skillRating = require("../modules/skillRating");
const userRouter = require("../routes/user");

function handler(router, method, path) {
  const layer = router.stack.find(
    (l) => l.route && l.route.path === path && l.route.methods[method]
  );
  if (!layer) throw new Error(`no ${method} ${path}`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

function makeRes() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
    sendStatus(code) {
      this.statusCode = code;
      this.body = code;
      return this;
    },
  };
}

async function call(router, method, path, { session = {}, params = {}, query = {} } = {}) {
  const res = makeRes();
  await handler(router, method, path)(
    { session, params, query, body: {}, headers: {}, connection: {} },
    res
  );
  return res;
}

describe("rating history and decayed profile ratings", function () {
  this.timeout(20000);
  const original = [];
  const day = 24 * 3600 * 1000;
  const now = Date.now();

  function stub(obj, key, value) {
    original.push([obj, key, obj[key]]);
    obj[key] = value;
  }

  before(async function () {
    await db.promise;
  });

  beforeEach(function () {
    stub(redis, "getBasicUserInfo", async () => ({ groups: [] }));
    stub(redis, "getUserStatus", async () => "offline");
    stub(redis, "inGame", async () => null);
    stub(redis, "hasPermission", async () => false);
    stub(redis, "getUserInfo", async (id) => ({ id, name: id }));
    stub(redis, "getUserPermissions", async () => ({ rank: 0, perms: {} }));
    stub(redis, "userInDonorGroup", async () => false);
  });

  afterEach(async function () {
    while (original.length) {
      const [obj, key, value] = original.pop();
      obj[key] = value;
    }
    await models.User.deleteMany({ id: /^ratingtest-/ });
    await models.SkillRatingHistory.deleteMany({ userId: /^ratingtest-/ });
  });

  it("serves decayed profile ratings and rank from the shared standings", async function () {
    await models.User.create({
      id: "ratingtest-leader",
      name: "ratingtest-leader",
      deleted: false,
      playedGame: true,
      stats: { Mafia: { all: { wins: { count: 10, total: 20 } } } },
      skillRating: {
        mu: 38,
        sigma: 5,
        gamesPlayed: 60,
        conservativeRank: 35.5,
        lastRatedAt: now,
      },
    });
    await models.User.create({
      id: "ratingtest-decayed",
      name: "ratingtest-decayed",
      deleted: false,
      playedGame: true,
      stats: { Mafia: { all: { wins: { count: 10, total: 20 } } } },
      skillRating: {
        mu: 45,
        sigma: 4,
        gamesPlayed: 60,
        conservativeRank: 43,
        // 30 grace + 90 half-life days -> mu edge and sigma gap halve.
        lastRatedAt: now - 120 * day,
      },
    });

    const res = await call(userRouter, "get", "/:id/profile", {
      params: { id: "ratingtest-decayed" },
    });
    expect(res.statusCode).to.equal(200);
    expect(res.body.skillRating.rank).to.equal(2);
    expect(res.body.skillRating.tier).to.equal("Bronze");
    expect(res.body.skillRating.mu).to.be.closeTo(35, 0.2);
    expect(res.body.skillRating.sigma).to.be.above(4);
    expect(res.body.skillRating.conservativeRank).to.be.closeTo(
      res.body.skillRating.mu - 0.5 * res.body.skillRating.sigma,
      1e-6
    );
    expect(res.body.skillRating.lastRatedAt).to.be.a("number");
  });

  it("reports profile rank from the same visible population as the leaderboard", async function () {
    await models.User.create({
      id: "ratingtest-hidden-high",
      name: "ratingtest-hidden-high",
      deleted: false,
      playedGame: true,
      settings: { hideStatistics: true },
      skillRating: {
        mu: 50,
        sigma: 1,
        gamesPlayed: 60,
        conservativeRank: 49.5,
        lastRatedAt: now,
      },
    });
    await models.User.create({
      id: "ratingtest-visible",
      name: "ratingtest-visible",
      deleted: false,
      playedGame: true,
      skillRating: {
        mu: 30,
        sigma: 2,
        gamesPlayed: 60,
        conservativeRank: 29,
        lastRatedAt: now,
      },
    });

    const profile = await call(userRouter, "get", "/:id/profile", {
      params: { id: "ratingtest-visible" },
    });
    expect(profile.body.skillRating.rank).to.equal(1);
    expect(profile.body.skillRating.tier).to.equal("Master");

    const hidden = await call(userRouter, "get", "/:id/profile", {
      params: { id: "ratingtest-hidden-high" },
    });
    expect(hidden.body.skillRating).to.equal(undefined);
  });

  it("returns sorted rating history points and the current effective rating", async function () {
    await models.User.create({
      id: "ratingtest-history",
      name: "ratingtest-history",
      deleted: false,
      playedGame: true,
      skillRating: {
        mu: 30,
        sigma: 6,
        gamesPlayed: 10,
        conservativeRank: 27,
        lastRatedAt: now - 2000 * 60,
      },
    });
    await models.SkillRatingHistory.create([
      {
        userId: "ratingtest-history",
        gameId: "g2",
        endTime: 2000,
        mu: 30,
        sigma: 6,
        conservativeRank: 27,
        muDelta: 2,
        sigmaDelta: -0.5,
      },
      {
        userId: "ratingtest-history",
        gameId: "g1",
        endTime: 1000,
        mu: 28,
        sigma: 6.5,
        conservativeRank: 24.75,
        muDelta: 1,
        sigmaDelta: -0.4,
      },
      {
        userId: "ratingtest-hidden",
        gameId: "g3",
        endTime: 3000,
        mu: 30,
        sigma: 6,
        conservativeRank: 27,
        muDelta: 0,
        sigmaDelta: 0,
      },
    ]);

    const res = await call(userRouter, "get", "/:id/rating-history", {
      params: { id: "ratingtest-history" },
    });
    expect(res.statusCode).to.equal(200);
    expect(res.body.userId).to.equal("ratingtest-history");
    expect(res.body.minRatedGames).to.equal(skillRating.MIN_RATED_GAMES);
    expect(res.body.points.map((p) => p.t)).to.deep.equal([1000, 2000]);
    expect(res.body.points[0].mu).to.be.closeTo(28, 1e-3);
    expect(res.body.points[1].r).to.be.closeTo(27, 1e-3);
    expect(res.body.points[1].d).to.be.closeTo(2, 1e-3);
    const effective = skillRating.getEffectiveSkillRating({
      mu: 30,
      sigma: 6,
      gamesPlayed: 10,
      lastRatedAt: now - 2000 * 60,
    });
    expect(res.body.current.mu).to.be.closeTo(effective.mu, 1e-2);
    expect(res.body.current.r).to.be.closeTo(effective.conservativeRank, 1e-2);
    expect(res.body.current.gamesPlayed).to.equal(10);
  });

  it("does not expose history for hidden statistics or unknown users", async function () {
    await models.User.create({
      id: "ratingtest-hidden",
      name: "ratingtest-hidden",
      deleted: false,
      playedGame: true,
      settings: { hideStatistics: true },
      skillRating: { mu: 35, sigma: 4, gamesPlayed: 60, conservativeRank: 33 },
    });
    await models.SkillRatingHistory.create({
      userId: "ratingtest-hidden",
      gameId: "g3",
      endTime: 3000,
      mu: 30,
      sigma: 6,
      conservativeRank: 27,
    });

    const hidden = await call(userRouter, "get", "/:id/rating-history", {
      params: { id: "ratingtest-hidden" },
    });
    expect(hidden.statusCode).to.equal(200);
    expect(hidden.body.points).to.deep.equal([]);
    expect(hidden.body.current).to.equal(null);

    const profile = await call(userRouter, "get", "/:id/profile", {
      params: { id: "ratingtest-hidden" },
    });
    expect(profile.body.skillRating).to.equal(undefined);

    const unknown = await call(userRouter, "get", "/:id/rating-history", {
      params: { id: "ratingtest-does-not-exist" },
    });
    expect(unknown.statusCode).to.equal(404);
  });
});
