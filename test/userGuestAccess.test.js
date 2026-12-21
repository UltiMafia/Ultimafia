require("dotenv").config();
const { expect } = require("chai");
const db = require("../db/db");
const models = require("../db/models");
const redis = require("../modules/redis");
const userRouter = require("../routes/user");
const familyRouter = require("../routes/family");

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

describe("guest access to public profiles and families", function () {
  this.timeout(20000);
  const original = [];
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
  });

  afterEach(async function () {
    while (original.length) {
      const [obj, key, value] = original.pop();
      obj[key] = value;
    }
    await models.User.deleteMany({ id: /^guestpage-/ });
    await models.Family.deleteMany({ id: /^guestpage-/ });
  });

  async function makeUser(id, extra = {}) {
    const user = new models.User({
      id,
      name: id,
      deleted: false,
      joined: 1,
      ...extra,
    });
    await user.save();
    return user;
  }

  it("returns a public profile to a signed-out visitor without private fields", async function () {
    await makeUser("guestpage-alice", {
      bio: "Hello",
      accounts: { discord: "private-discord" },
      settings: { hideJoinDate: true },
    });

    const res = await call(userRouter, "get", "/:id/profile", {
      params: { id: "guestpage-alice" },
    });

    expect(res.statusCode).to.equal(200);
    expect(res.body.id).to.equal("guestpage-alice");
    expect(res.body.name).to.equal("guestpage-alice");
    expect(res.body.accounts).to.equal(undefined);
    expect(res.body.joined).to.equal(undefined);
    expect(res.body.isFriend).to.equal(false);
    expect(res.body.isFriendRequested).to.equal(false);
    expect(res.body.currentLove).to.equal(null);
    expect(res.body.karmaInfo).to.deep.equal({ voteCount: 0, vote: 0 });
  });

  it("keeps profiles public when the viewer is a guest and the profile has a lover", async function () {
    const alice = await makeUser("guestpage-alice2");
    const partner = await makeUser("guestpage-partner");
    await models.Love.create({
      userId: alice.id,
      loveId: partner.id,
      type: "Lover",
    });

    const res = await call(userRouter, "get", "/:id/profile", {
      params: { id: "guestpage-alice2" },
    });

    expect(res.statusCode).to.equal(200);
    expect(res.body.love.id).to.equal("guestpage-partner");
    expect(res.body.isLove).to.equal(true);
    expect(res.body.isMarried).to.equal(false);
  });

  it("serves profile friends and recent games without a login", async function () {
    await makeUser("guestpage-bob");

    const friends = await call(userRouter, "get", "/:id/friends", {
      params: { id: "guestpage-bob" },
    });
    expect(friends.statusCode).to.equal(200);
    expect(friends.body).to.deep.equal([]);

    const games = await call(userRouter, "get", "/:id/games", {
      params: { id: "guestpage-bob" },
    });
    expect(games.statusCode).to.equal(200);
    expect(games.body.games).to.deep.equal([]);
    expect(games.body.total).to.equal(0);
  });

  it("returns a family page to a signed-out visitor without member controls", async function () {
    const leader = await makeUser("guestpage-leader");
    const family = await models.Family.create({
      id: "guestpage-family",
      name: "Guest Family",
      leader: leader._id,
      founder: leader._id,
      members: [leader._id],
      bio: "Open to guests",
    });

    const res = await call(familyRouter, "get", "/:familyId/profile", {
      params: { familyId: family.id },
    });

    expect(res.statusCode).to.equal(200);
    expect(res.body.id).to.equal("guestpage-family");
    expect(res.body.name).to.equal("Guest Family");
    expect(res.body.isLeader).to.equal(false);
    expect(res.body.canManageApplications).to.equal(false);
    expect(res.body.userRole).to.equal(null);
    expect(res.body.stockInfo).to.equal(null);
    expect(res.body.members).to.have.lengthOf(1);
  });
});
