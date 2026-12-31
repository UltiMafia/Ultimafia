require("dotenv").config();
const { expect } = require("chai");
const db = require("../db/db");
const models = require("../db/models");
const redis = require("../modules/redis");
const userRouter = require("../routes/user");
const familyRouter = require("../routes/family");
const constants = require("../data/constants");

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
    stub(redis, "getUserInfo", async (id) => ({ id, name: id }));
    stub(redis, "getUserPermissions", async () => ({ rank: 0, perms: {} }));
    stub(redis, "userInDonorGroup", async () => false);
  });

  afterEach(async function () {
    while (original.length) {
      const [obj, key, value] = original.pop();
      obj[key] = value;
    }
    await models.User.deleteMany({ id: /^guestpage-/ });
    await models.Family.deleteMany({ id: /^guestpage-/ });
    await models.Game.deleteMany({ id: /^guestpage-game-/ });
    await models.ArchivedGame.deleteMany({ description: /^guestpage-/ });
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

  it("gives new guests the same skippable tutorial prompt as new accounts", async function () {
    await makeUser("guestpage-prompt", {
      guest: true,
      joined: constants.tutorialPromptSince + 1000,
      tutorialCompleted: false,
    });
    const session = { user: { id: "guestpage-prompt", csrf: 123 } };

    const initial = await call(userRouter, "get", "/info", { session });
    expect(initial.statusCode).to.equal(200);
    expect(initial.body.guest).to.equal(true);
    expect(initial.body.tutorialPrompt).to.equal(true);

    await models.User.updateOne(
      { id: "guestpage-prompt" },
      { $set: { tutorialCompleted: true } }
    );
    const completed = await call(userRouter, "get", "/info", { session });
    expect(completed.body.tutorialPrompt).to.equal(false);
  });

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

  it("shows guests only public, non-anonymous profile game history", async function () {
    const target = await makeUser("guestpage-games");
    const game = (id, endTime, extra = {}) =>
      models.Game.create({
        id,
        type: "Mafia",
        lobby: "Main",
        endTime,
        users: [target._id],
        players: [],
        winners: [],
        ...extra,
      });

    const hiddenGames = [
      await game("guestpage-game-private", 600, { private: true }),
      await game("guestpage-game-anon", 500, { anonymousGame: true }),
      await game("guestpage-game-broken", 400, { broken: true }),
      await game("guestpage-game-testing", 300, { lobby: "Testing" }),
    ];
    const publicGame = await game("guestpage-game-public", 100);
    await models.User.updateOne(
      { _id: target._id },
      { $set: { games: [...hiddenGames, publicGame].map((g) => g._id) } }
    );
    const privateArchived = await game("guestpage-game-archived-private", 50, {
      private: true,
    });
    const publicArchived = await game("guestpage-game-archived-public", 40);
    await models.ArchivedGame.create([
      {
        user: target._id,
        game: privateArchived._id,
        description: "guestpage-private",
      },
      {
        user: target._id,
        game: publicArchived._id,
        description: "guestpage-public",
      },
    ]);

    const profile = await call(userRouter, "get", "/:id/profile", {
      params: { id: target.id },
    });
    expect(profile.statusCode).to.equal(200);
    expect(profile.body.games.map((g) => g.id)).to.deep.equal([
      publicGame.id,
    ]);
    expect(profile.body.archivedGames.map((g) => g.id)).to.deep.equal([
      publicArchived.id,
    ]);
    expect(profile.body.totalGames).to.equal(2);
    expect(profile.body.maxGamesPage).to.equal(1);

    const games = await call(userRouter, "get", "/:id/games", {
      params: { id: target.id },
    });
    expect(games.statusCode).to.equal(200);
    expect(games.body.total).to.equal(2);
    expect(games.body.games.map((g) => g.id)).to.deep.equal([
      publicGame.id,
      publicArchived.id,
    ]);
  });

  it("marks private profile games reviewable only for players who were in them", async function () {
    const owner = await makeUser("guestpage-private-owner");
    const viewer = await makeUser("guestpage-private-viewer");
    const outsider = await makeUser("guestpage-private-outsider");
    const playerIdMap = JSON.stringify({
      [owner.id]: "p1",
      [viewer.id]: "p2",
    });
    const game = await models.Game.create({
      id: "guestpage-game-private-participant",
      type: "Mafia",
      lobby: "Main",
      endTime: 200,
      private: true,
      users: [owner._id, viewer._id],
      players: ["p1", "p2"],
      winners: [],
      playerIdMap,
    });
    const archivedGame = await models.Game.create({
      id: "guestpage-game-private-archived-participant",
      type: "Mafia",
      lobby: "Main",
      endTime: 100,
      private: true,
      users: [owner._id, viewer._id],
      players: ["p1", "p2"],
      winners: [],
      playerIdMap,
    });
    await models.ArchivedGame.create({
      user: owner._id,
      game: archivedGame._id,
      description: "guestpage-private",
    });
    await models.User.updateOne(
      { _id: owner._id },
      { $set: { games: [game._id] } }
    );

    const participantProfile = await call(userRouter, "get", "/:id/profile", {
      params: { id: owner.id },
      session: { user: { id: viewer.id } },
    });
    expect(participantProfile.statusCode).to.equal(200);
    const participantGame = participantProfile.body.games.find((row) => row.id === game.id);
    expect(participantGame.reviewable).to.equal(true);
    expect(participantGame).not.to.have.property("playerIdMap");
    const participantArchived = participantProfile.body.archivedGames.find((row) => row.id === archivedGame.id);
    expect(participantArchived.reviewable).to.equal(true);
    expect(participantArchived).not.to.have.property("playerIdMap");

    const participantGames = await call(userRouter, "get", "/:id/games", {
      params: { id: owner.id },
      session: { user: { id: viewer.id } },
    });
    expect(participantGames.statusCode).to.equal(200);
    const participantRow = participantGames.body.games.find((row) => row.id === game.id);
    expect(participantRow.reviewable).to.equal(true);
    expect(participantRow).not.to.have.property("playerIdMap");

    const outsiderProfile = await call(userRouter, "get", "/:id/profile", {
      params: { id: owner.id },
      session: { user: { id: outsider.id } },
    });
    expect(outsiderProfile.statusCode).to.equal(200);
    expect(outsiderProfile.body.games.find((row) => row.id === game.id).reviewable).to.equal(false);
    expect(outsiderProfile.body.archivedGames.find((row) => row.id === archivedGame.id).reviewable).to.equal(false);

    const outsiderGames = await call(userRouter, "get", "/:id/games", {
      params: { id: owner.id },
      session: { user: { id: outsider.id } },
    });
    expect(outsiderGames.statusCode).to.equal(200);
    expect(outsiderGames.body.games.find((row) => row.id === game.id).reviewable).to.equal(false);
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
