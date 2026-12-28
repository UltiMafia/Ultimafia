const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const express = require("express");
const WebSocket = require("ws");
require("dotenv").config();
const db = require("../db/db");
const models = require("../db/models");
const redis = require("../modules/redis");
const commentRouter = require("../routes/comment");
const setupRouter = require("../routes/setup");
const gameRouter = require("../routes/game");
const { stringifyMessage, parseMessage } = require("../lib/sockets");
const GameUser = require("../Games/core/User");
const { startChatServer, stopChatServer } = require("./helpers/chatServer");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeApp(sessionRef) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const id = req.headers["x-test-user"];
    req.session = { user: { id, _id: sessionRef.get(id) } };
    next();
  });
  app.use("/api/comment", commentRouter);
  app.use("/api/setup", setupRouter);
  app.use("/api/game", gameRouter);
  return app;
}

async function clearRate(id) {
  const keys = await redis.client.keysAsync(`user:${id}:rateLimit:*`);
  if (keys.length) await redis.client.delAsync(keys);
}

function chatClient(port, userId) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const events = [];
  const c = {
    events,
    send: (event, data) => ws.send(stringifyMessage(event, data)),
    close: () => ws.terminate(),
    async waitFor(name, pred = () => true, ms = 10000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const hit = events.find(([event, data]) => event === name && pred(data));
        if (hit) return hit[1];
        await sleep(25);
      }
      throw new Error(`no ${name} for ${userId}`);
    },
  };
  c.ready = new Promise((resolve) => {
    ws.on("message", async (raw) => {
      raw = raw.toString();
      if (raw === "p") return ws.send("p");
      const [event, data] = parseMessage(raw);
      events.push([event, data]);
      if (event === "connected") c.send("auth", await redis.createAuthToken(userId));
      if (event === "chatInfo") resolve(data);
    });
  });
  return c;
}

describe("Guest permissions", function () {
  this.timeout(30000);
  let server, baseUrl, sessionRef;
  const tag = randomUUID().slice(0, 8);
  const ids = {
    guest: `gpGuest${tag}`,
    user: `gpUser${tag}`,
    profile: `gpProfile${tag}`,
  };
  let guest, user, profile;
  let previousBotKey;

  before(async function () {
    await db.promise;
    previousBotKey = process.env.BOT_KEY;
    process.env.BOT_KEY = `gp-bot-${tag}`;
    for (const [key, id] of Object.entries(ids)) {
      await models.User.deleteMany({ id });
    }
    guest = await models.User.create({
      id: ids.guest,
      name: `GPGuest${tag}`,
      guest: true,
      deleted: false,
      joined: Date.now(),
      settings: {},
    });
    user = await models.User.create({
      id: ids.user,
      name: `GPUser${tag}`,
      deleted: false,
      joined: Date.now(),
      settings: {},
    });
    profile = await models.User.create({
      id: ids.profile,
      name: `GPProfile${tag}`,
      deleted: false,
      joined: Date.now(),
      settings: {},
    });
    sessionRef = new Map([
      [ids.guest, guest._id],
      [ids.user, user._id],
      [ids.profile, profile._id],
    ]);
    await redis.cacheUserPermissions(ids.guest);
    await redis.cacheUserPermissions(ids.user);
    const app = makeApp(sessionRef);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async function () {
    if (previousBotKey === undefined) delete process.env.BOT_KEY;
    else process.env.BOT_KEY = previousBotKey;
    if (server) await new Promise((resolve) => server.close(resolve));
    const userIds = Object.values(ids);
    await models.Comment.deleteMany({ author: { $in: [guest._id, user._id, profile._id] } });
    await models.Setup.deleteMany({ creator: guest._id });
    await models.User.deleteMany({ id: { $in: userIds } });
    for (const id of userIds) {
      const keys = await redis.client.keysAsync(`user:${id}:*`);
      if (keys.length) await redis.client.delAsync(keys);
    }
  });

  async function get(path, userId) {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: userId ? { "x-test-user": userId } : {},
    });
    return { status: response.status, body: await response.text() };
  }

  async function post(path, userId, body) {
    await clearRate(userId);
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-test-user": userId,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.text() };
  }

  it("blocks guests from the lobby wall but allows setup walls and account posts", async function () {
    for (const location of ["lobby", "lobby-Main"]) {
      const denied = await post("/api/comment", ids.guest, { content: "hi", location });
      assert.equal(denied.status, 403, location);
      assert.match(denied.body, /lobby wall/i, location);
    }
    const setupWall = await post("/api/comment", ids.guest, {
      content: "setup wall ok",
      location: `setup/gp-${tag}`,
    });
    assert.equal(setupWall.status, 200, setupWall.body);
    const accountPost = await post("/api/comment", ids.user, {
      content: "account lobby post",
      location: `lobby-gp-${tag}`,
    });
    assert.equal(accountPost.status, 200, accountPost.body);
    assert.equal(await models.Comment.countDocuments({ location: "lobby", author: guest._id }), 0);
  });

  it("hides the lobby wall from guests and logged-out visitors but keeps other walls open", async function () {
    const q = (loc) => encodeURIComponent(loc);
    for (const location of ["lobby", "lobby-Main"]) {
      for (const [who, userId] of [["guest", ids.guest], ["anonymous", undefined]]) {
        const denied = await get(`/api/comment?location=${q(location)}`, userId);
        assert.equal(denied.status, 403, `${location} ${who}`);
        assert.match(denied.body, /log in to see the lobby wall/i, `${location} ${who}`);
      }
    }

    const mixed = await get(
      `/api/comment?locations=${q("lobby")},${q(`setup/gp-${tag}`)}`,
      ids.guest
    );
    assert.equal(mixed.status, 403, mixed.body);

    const account = await get(`/api/comment?location=${q("lobby")}`, ids.user);
    assert.equal(account.status, 200, account.body);

    const setupWall = await get(`/api/comment?location=${q(`setup/gp-${tag}`)}`, ids.guest);
    assert.equal(setupWall.status, 200, setupWall.body);

    for (const [who, userId] of [["guest", ids.guest], ["anonymous", undefined]]) {
      const profileWall = await get(`/api/comment?location=${q(ids.profile)}`, userId);
      assert.equal(profileWall.status, 200, `${who} ${profileWall.body}`);
    }
  });

  it("blocks guests from profile walls (own and others) while accounts can post", async function () {
    for (const location of [ids.guest, ids.profile]) {
      const denied = await post("/api/comment", ids.guest, { content: "hi", location });
      assert.equal(denied.status, 403, location);
      assert.match(denied.body, /profiles/i, location);
    }
    const allowed = await post("/api/comment", ids.user, {
      content: "account profile post",
      location: ids.profile,
    });
    assert.equal(allowed.status, 200, allowed.body);
    assert.equal(await models.Comment.countDocuments({ author: guest._id }), 1);
  });

  it("blocks guests from creating setups", async function () {
    const denied = await post("/api/setup/create", ids.guest, {
      name: `Guest setup ${tag}`,
      gameType: "Mafia",
      roles: [{}],
      count: {},
    });
    assert.equal(denied.status, 403, denied.body);
    assert.match(denied.body, /guests cannot create or edit setups/i);
    assert.equal(await models.Setup.countDocuments({ creator: guest._id }), 0);
  });

  it("lets guests reach the host-game flow instead of refusing them as guests", async function () {
    const response = await post("/api/game/host", ids.guest, {
      gameType: "Mafia",
      lobby: "Main",
      setup: `missing-setup-${tag}`,
    });
    assert.notEqual(response.status, 403, response.body);
    assert.doesNotMatch(response.body, /create an account to host/i);
    assert.match(response.body, /setup not found/i);
  });

  it("keeps the game-admission claims on game worker users", function () {
    const user = new GameUser({ id: "gp-worker-user", authGameId: "game-1", joinMode: "play" });
    assert.equal(user.authGameId, "game-1");
    assert.equal(user.joinMode, "play");
  });

  it("allows a guest to open a DM and exchange messages", async function () {
    const other = await models.User.create({
      id: `gpDm${tag}`,
      name: `GPDm${tag}`,
      deleted: false,
      joined: Date.now(),
      settings: {},
      blockedUsers: [],
    });
    try {
      await redis.cacheUserInfo(ids.guest, true);
      await redis.cacheUserInfo(other.id, true);
      const chat = await startChatServer();
      try {
        const a = chatClient(chat.port, ids.guest);
        const b = chatClient(chat.port, other.id);
        await Promise.all([a.ready, b.ready]);
        a.send("newDMChannel", [other.id]);
        const info = await a.waitFor("newDirectChannel");
        const channelId = info.channel.id;
        assert.equal(channelId.length, 32);
        assert.ok(info.channel.members.some((m) => m.id === ids.guest && m.guest === true));
        a.send("getChannel", channelId);
        b.send("getChannel", channelId);
        await Promise.all([a.waitFor("channel"), b.waitFor("channel")]);
        await sleep(600);
        a.send("sendMessage", "hello from guest");
        const received = await b.waitFor("message", (m) => m.content === "hello from guest");
        assert.equal(received.sender.id, ids.guest);
        assert.equal(received.sender.guest, true);
        a.close();
        b.close();
      } finally {
        stopChatServer(chat);
        await models.ChatChannel.deleteMany({ memberIds: { $in: [ids.guest, other.id] } });
        await models.ChannelOpen.deleteMany({ user: { $in: [ids.guest, other.id] } });
        await models.Notification.deleteMany({ user: { $in: [ids.guest, other.id] } });
        await models.ChatMessage.deleteMany({ senderId: { $in: [ids.guest, other.id] } });
      }
    } finally {
      await models.User.deleteMany({ id: other.id });
      const keys = await redis.client.keysAsync(`user:${other.id}:*`);
      if (keys.length) await redis.client.delAsync(keys);
    }
  });
});
