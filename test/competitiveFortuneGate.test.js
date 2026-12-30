// Competitive fortune gate at the real HTTP boundary (host and connect).
// Storage, permissions and the game-worker boundary are controlled.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const express = require("express");
const constants = require("../data/constants");
const { loadModule } = require("./helpers/vmModuleLoader");

const root = path.resolve(__dirname, "..");

function query(value) {
  return {
    select() { return this; },
    populate() { return this; },
    lean() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

const body = {
  gameType: "Mafia",
  setup: "fortune-setup",
  lobby: "Competitive",
  competitive: true,
  pregameWaitLength: 4,
  extendLength: 1,
};

function fixture({ points, goldHearts = 4, openPhaseEndedAt = null } = {}) {
  const state = { created: [], games: new Map(), errors: [], authCalls: 0, gameId: null, left: [] };
  const setup = {
    id: "fortune-setup",
    name: "Fixture",
    gameType: "Mafia",
    ranked: true,
    competitive: true,
    total: 5,
    roles: '[{"Villager":4,"Mafioso":1}]',
  };
  const setupDoc = { ...setup, toJSON: () => ({ ...setup }) };
  let setting;
  let now = 100_000;
  const errors = require("../lib/errors");
  const models = {
    CompetitiveFortune: {
      findById(id) {
        assert.equal(id, "requirement");
        return query(setting);
      },
      async updateOne(filter, update, options) {
        assert.equal(filter._id, "requirement");
        assert.equal(options.upsert, true);
        setting = { requirement: update.$set.requirement };
      },
    },
    ModAction: class {
      constructor(fields) { Object.assign(this, fields); }
      async save() { state.action = this; }
    },
    Setup: { findOne: () => query(setupDoc) },
    LeavePenalty: { findOne: () => query(null) },
    Game: { findOne: () => query(null) },
    User: { findOne: () => query({ _id: "host-db", id: "host", name: "Fixture" }) },
  };
  const makeFortune = () => loadModule("modules/competitiveFortune.js", {
    "../db/models": models,
    "../data/constants": constants,
  }, { globals: { Date: { now: () => now } } });
  const competitiveFortune = makeFortune();
  const redis = {
    hasPermission: async (id, name) => id === "admin" && name === "manageCompetitive",
    getUserInfo: async () => ({ name: "Fixture", goldHearts, points }),
    getCompRoundInfo: async () => ({
      seasonNumber: 12,
      round: { season: 12, number: 1, currentDay: 1, completed: false, openPhaseEndedAt },
      seasonPaused: false,
      allowedSetups: [{ id: setup.id }],
    }),
    getSetCreatingGame: async () => false,
    unsetCreatingGame: async () => {},
    inGame: async () => state.gameId,
    gameExists: async (id) => state.games.has(id),
    leaveGame: async (userId, gameId) => {
      state.cleared = { userId, gameId };
      if (state.gameId === gameId) state.gameId = null;
    },
    getGameState: async (id) => state.games.get(id)?.gameState,
    hostingScheduled: async () => false,
    getOpenGames: async () => [],
    getGameInfo: async (id) => state.games.get(id),
    getGameConnectionInfo: async (id) => state.games.get(id),
    createAuthToken: async () => "token",
  };
  const lobbyName = require("../modules/lobbyName");
  const rehost = loadModule("modules/rehost.js", {
    "../db/models": models,
    crypto: require("node:crypto"),
    "./redis": redis,
    "./lobbyName": lobbyName,
  });
  const router = loadModule("routes/game.js", {
    "../Games/core/tutorial/storylines": {},
    "../Games/core/tutorial/setup": { id: "fixture-tutorial" },
    express,
    "../data/constants": constants,
    "../db/models": models,
    "./utils": {
      verifyLoggedIn: async () => { state.authCalls++; return "host"; },
      verifyPermission: async () => true,
      validProp: (value) => /^[a-zA-Z0-9 -]+$/.test(value),
      rateLimit: async () => true,
      getIP: () => "198.51.100.10",
    },
    "./gameListPaging": {},
    "../lib/Utils": {},
    "../modules/redis": redis,
    "../modules/competitiveTiming": require("../modules/competitiveTiming"),
    "../modules/competitiveFortune": competitiveFortune,
    "../modules/gameLoadBalancer": {
      leaveGame: async (userId, gameId) => {
        const current = state.gameId;
        if (!current || (gameId != null && current !== gameId)) return;
        state.left.push({ userId, gameId });
        if (state.gameId === gameId) state.gameId = null;
        state.onLeave?.();
        await state.finishLeaving;
      },
      createGame: async (userId, type, settings) => {
        const id = `created-${state.created.length}`;
        state.created.push({ userId, type, settings });
        state.games.set(id, { id, type, hostId: userId, settings });
        return id;
      },
      notifyRehost: async () => {},
    },
    "../modules/rehost": rehost,
    "../modules/lobbyName": lobbyName,
    "../modules/reviewPlayerSettings": {},
    "../modules/blocks": { gameBlockedWithAny: async () => false },
    "../modules/logging": () => ({ error: (error) => state.errors.push(String(error)) }),
    axios: () => { throw new Error("No external notifications allowed"); },
    "../modules/devApi/policy": { devApiEnabled: () => false },
    "../modules/fingerprintBan": { normalizeFingerprint: () => null },
    "../modules/fingerprintRecords": { prepareFingerprint: () => null },
    "../modules/userEvidence": { recordUserEvidence: async () => null },
    "../modules/blockedIpRange": { isBlockedIP: () => false },
    "../modules/guestPolicy": {
      guestsAllowedInGame: () => true,
      guestLimitMessage: () => "",
    },
    "../lib/errors": require("../lib/errors"),
  });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const id = req.get("x-fixture-user");
    req.session = { user: id ? { id } : null };
    next();
  });
  app.use("/api/game", router);
  app.use("/api/competitive", loadModule("routes/competitive.js", {
    express, shortid: require("shortid"), "../lib/Random": {},
    "../db/models": models, "../modules/redis": redis, mongodb: {},
    "./utils": loadModule("routes/utils.js", {
      shortid: require("shortid"), "../db/models": models, "../modules/redis": redis,
      "../lib/Random": {}, "../data/constants": constants, "../json/names": {},
      "../lib/errors": errors, "../modules/accountLinkage": {},
      "../modules/clientIp": require("../modules/clientIp"),
    }),
    "../modules/logging": () => ({ error: (error) => state.errors.push(String(error)) }),
    "../lib/errors": errors,
    "../modules/competitiveTiming": require("../modules/competitiveTiming"),
    "../modules/competitiveFortune": competitiveFortune,
  }));
  return {
    state, app, competitiveFortune, makeFortune, redis, models,
    advance: (ms) => { now += ms; },
    seed: (value) => { setting = { requirement: value }; },
  };
}

describe("Competitive fortune gate over HTTP", function () {
  this.timeout(10000);
  let server;

  afterEach(async function () {
    if (server) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      server = null;
    }
  });

  async function listen(fixtureState) {
    server = await new Promise((resolve) => {
      const listening = fixtureState.app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    return `http://127.0.0.1:${server.address().port}/api/game`;
  }

  async function host(url, payload) {
    const response = await fetch(`${url}/host`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, text: await response.text() };
  }

  function requirementUrl(url) {
    return new URL("/api/competitive/fortuneRequirement", url);
  }

  function saveRequirement(url, requirement, actor = "admin") {
    return fetch(requirementUrl(url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-fixture-user": actor },
      body: JSON.stringify({ requirement }),
      signal: AbortSignal.timeout(5000),
    });
  }

  it("joining another game does not release postgame until an explicit leave", async function () {
    const fixtureState = fixture({ points: 800 });
    const { redis } = fixtureState;
    const { state } = fixtureState;
    state.games.set("old", { gameState: "Postgame" });
    state.games.set("next", { type: "Mafia", port: 3010, settings: {} });
    state.gameId = "old";
    const tokens = [];
    redis.createAuthToken = async (userId, evidence) => {
      assert.equal(evidence.gameId, "next");
      assert.equal(evidence.joinMode, "play");
      tokens.push(evidence.joinMode);
      return "token";
    };
    const url = await listen(fixtureState);

    const join = await fetch(`${url}/next/connect`, { method: "POST", signal: AbortSignal.timeout(5000) });
    assert.equal(join.status, 200);
    assert.equal(state.gameId, "old");
    assert.deepEqual(state.left, []);
    assert.deepEqual(tokens, ["play"]);

    const left = await fetch(`${url}/leave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: "old" }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(left.status, 200);
    assert.deepEqual(state.left, [{ userId: "host", gameId: "old" }]);
    assert.equal(state.gameId, null);

    const joinAfterLeave = await fetch(`${url}/next/connect`, { method: "POST", signal: AbortSignal.timeout(5000) });
    assert.equal(joinAfterLeave.status, 200);
    assert.deepEqual(tokens, ["play", "play"]);
  });

  it("concurrent explicit leaves share one cleanup", async function () {
    const fixtureState = fixture({ points: 800 });
    const { state } = fixtureState;
    state.games.set("old", { gameState: "Postgame" });
    state.gameId = "old";
    let leaveStarted;
    const started = new Promise(resolve => { leaveStarted = resolve; });
    let finishLeaving;
    state.finishLeaving = new Promise(resolve => { finishLeaving = resolve; });
    state.onLeave = leaveStarted;
    const url = await listen(fixtureState);

    const first = fetch(`${url}/leave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: "old" }),
      signal: AbortSignal.timeout(5000),
    });
    await started;
    const second = fetch(`${url}/leave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: "old" }),
      signal: AbortSignal.timeout(5000),
    });
    await new Promise(setImmediate);
    assert.deepEqual(state.left, [{ userId: "host", gameId: "old" }]);
    finishLeaving();
    const responses = await Promise.all([first, second]);
    assert.deepEqual(responses.map(response => response.status), [200, 200]);
    assert.equal(state.left.length, 1);
    assert.equal(state.gameId, null);
  });

  it("reconnecting to postgame or looking up another game does not leave it", async function () {
    const fixtureState = fixture({ points: 800 });
    const { state } = fixtureState;
    state.games.set("old", { type: "Mafia", port: 3010, settings: {}, gameState: "Postgame" });
    state.games.set("next", { type: "Mafia", port: 3010, settings: {} });
    state.gameId = "old";
    const url = await listen(fixtureState);
    assert.equal((await fetch(`${url}/old/connect`, { method: "POST" })).status, 200);
    assert.equal((await fetch(`${url}/next/connect`)).status, 200);
    assert.equal((await fetch(`${url}/next/connect?spectate=true`)).status, 200);
    assert.equal((await fetch(`${url}/next/connect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spectate: true }),
    })).status, 200);
    assert.equal(state.gameId, "old");
    assert.deepEqual(state.left, []);
  });

  it("hosting clears a missing game by ID without contacting a worker", async function () {
    const fixtureState = fixture({ points: 1000 });
    const { state } = fixtureState;
    state.gameId = "missing";
    const url = await listen(fixtureState);
    const hosted = await host(url, body);
    assert.equal(hosted.status, 200, hosted.text);
    assert.deepEqual(state.cleared, { userId: "host", gameId: "missing" });
    assert.deepEqual(state.left, []);
  });

  it("hosting refuses live and postgame games until the player leaves", async function () {
    const fixtureState = fixture({ points: 1000 });
    const { state } = fixtureState;
    state.gameId = "old";
    state.games.set("old", { gameState: "Day" });
    const url = await listen(fixtureState);
    assert.equal((await host(url, body)).status, 409);
    assert.deepEqual(state.left, []);

    state.games.set("old", { gameState: "Postgame" });
    assert.equal((await host(url, body)).status, 409);
    assert.deepEqual(state.left, []);
    assert.equal(state.created.length, 0);

    const left = await fetch(`${url}/leave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: "old" }),
    });
    assert.equal(left.status, 200);
    assert.deepEqual(state.left, [{ userId: "host", gameId: "old" }]);
    const hosted = await host(url, body);
    assert.equal(hosted.status, 200, hosted.text);
    assert.equal(state.created.length, 1);
  });

  it("publishes the default, then honors a saved value and 0 without restarting the web process", async function () {
    const fixtureState = fixture({ points: -1 });
    const url = await listen(fixtureState);
    const initial = await fetch(requirementUrl(url));
    assert.equal(initial.status, 200);
    assert.equal((await initial.json()).requirement, 500);
    const saved = await saveRequirement(url, 700);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).requirement, 700);
    assert.equal((await (await fetch(requirementUrl(url))).json()).requirement, 700);
    assert.equal((await host(url, body)).text, "You need at least 700 fortune to play competitive games.");
    assert.equal((await saveRequirement(url, 0)).status, 200);
    const result = await host(url, body);
    assert.equal(result.status, 200, result.text);
    assert.ok(!require("../modules/publicModLog").publicStoredNames().includes(fixtureState.state.action.name));
  });

  it("rejects member and unauthenticated updates without modifying the setting", async function () {
    const fixtureState = fixture({});
    fixtureState.seed(700);
    const url = await listen(fixtureState);
    const member = await saveRequirement(url, 0, "member");
    assert.equal(member.status, 403);
    assert.equal(await member.text(), "You do not have the required permissions.");
    const guest = await saveRequirement(url, 0, "");
    assert.equal(guest.status, 401);
    assert.equal(await fixtureState.makeFortune().getRequirement(), 700);
  });

  it("rejects invalid values without corrupting the stored setting", async function () {
    const fixtureState = fixture({});
    fixtureState.seed(700);
    const url = await listen(fixtureState);
    for (const value of [-1, NaN, 0.5, 1_000_001, "500", undefined]) {
      assert.equal((await saveRequirement(url, value)).status, 400, String(value));
      assert.equal(await fixtureState.makeFortune().getRequirement(), 700);
    }
    // JSON encodes NaN as null; also test non-JSON NaN at the accessor boundary.
    assert.equal(await fixtureState.competitiveFortune.setRequirement(NaN), false);
    assert.equal(await fixtureState.makeFortune().getRequirement(), 700);
  });

  it("refreshes another process's cache after 30 seconds and falls back for invalid storage", async function () {
    const { competitiveFortune, makeFortune, advance, seed } = fixture();
    const worker = makeFortune();
    assert.equal(await worker.getRequirement(), 500);
    assert.equal(await competitiveFortune.setRequirement(700), true);
    assert.equal(await makeFortune().getRequirement(), 700, "fresh process reads Mongo");
    advance(29_999);
    assert.equal(await worker.getRequirement(), 500);
    advance(1);
    assert.equal(await worker.getRequirement(), 700);
    for (const value of [-1, NaN, 0.5, 1_000_001, "500", undefined]) {
      seed(value);
      assert.equal(await makeFortune().getRequirement(), 500);
    }
  });

  it("uses the runtime requirement in the worker seat gate without starting a game worker", async function () {
    const { competitiveFortune, models, redis } = fixture({ points: -1 });
    const source = fs.readFileSync(path.join(root, "Games/core/Game.js"), "utf8");
    const start = source.indexOf("  async seatBlockReason(user) {");
    const end = source.indexOf("  async seatPlayer(user, isBot) {", start);
    assert.ok(start >= 0 && end > start);
    const game = vm.runInNewContext(`({${source.slice(start, end)}})`, {
      constants, models, redis, competitiveFortune,
      routeUtils: { verifyPermission: async () => true },
      isRoundPlayable: () => true,
    });
    game.banned = {};
    game.competitive = true;
    game.getBoundCompetitiveRound = async () => ({});
    await competitiveFortune.setRequirement(700);
    assert.equal(await game.seatBlockReason({ id: "player" }), "You need at least 700 fortune to play competitive games.");
    await competitiveFortune.setRequirement(0);
    assert.equal(await game.seatBlockReason({ id: "player" }), null);
  });

  function depletedPlayer() {
    const fixtureState = fixture({ points: 500, goldHearts: 0 });
    // A cached zero triggered the old gate; a missing field did not.
    const getUserInfo = fixtureState.redis.getUserInfo;
    fixtureState.redis.getUserInfo = async () => ({ ...(await getUserInfo()), redHearts: 0 });
    return fixtureState;
  }

  it("allows ranked hosting with a depleted legacy balance", async function () {
    const fixtureState = depletedPlayer();
    const url = await listen(fixtureState);
    const ranked = { ...body, lobby: "Main", ranked: true, competitive: false };
    const result = await host(url, ranked);
    assert.equal(result.status, 200, result.text);
    assert.equal(fixtureState.state.created[0].settings.ranked, true);
    assert.deepEqual(fixtureState.state.errors, []);
  });

  it("allows ranked joining with a depleted legacy balance", async function () {
    const fixtureState = depletedPlayer();
    const url = await listen(fixtureState);
    fixtureState.state.games.set("ranked-game", {
      id: "ranked-game", type: "Mafia", port: 3010, hostId: "host",
      lobby: "Main", players: [], settings: { ranked: true, guests: false },
    });
    const response = await fetch(`${url}/ranked-game/connect`, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).token, "token");
    assert.deepEqual(fixtureState.state.errors, []);
  });

  it("still rejects competitive hosting with no gold hearts", async function () {
    const fixtureState = fixture({ points: 500, goldHearts: 0 });
    const url = await listen(fixtureState);
    const blocked = await host(url, body);
    assert.equal(blocked.status, 400);
    assert.match(blocked.text, /Gold Hearts are depleted/);
    assert.deepEqual(fixtureState.state.errors, []);
  });

  it("host rejects a competitive game below 500 fortune", async function () {
    const fixtureState = fixture({ points: 499 });
    const url = await listen(fixtureState);
    assert.equal(await fixtureState.competitiveFortune.getRequirement(), 500);
    assert.equal(fixtureState.state.authCalls, 0);
    const result = await host(url, body);
    assert.equal(result.status, 400);
    assert.equal(result.text, "You need at least 500 fortune to play competitive games.");
    assert.equal(fixtureState.state.created.length, 0);
    assert.deepEqual(fixtureState.state.errors, []);
    assert.ok(fixtureState.state.authCalls > 0, "request crosses the session seam");
  });

  it("host rejects a competitive game when fortune is missing", async function () {
    const fixtureState = fixture({});
    const url = await listen(fixtureState);
    const result = await host(url, body);
    assert.equal(result.status, 400);
    assert.equal(result.text, "You need at least 500 fortune to play competitive games.");
    assert.equal(fixtureState.state.created.length, 0);
  });

  it("host allows a competitive game at exactly 500 fortune", async function () {
    const fixtureState = fixture({ points: 500 });
    const url = await listen(fixtureState);
    const result = await host(url, body);
    assert.equal(result.status, 200, result.text);
    assert.equal(fixtureState.state.created.length, 1);
    assert.equal(fixtureState.state.created[0].settings.competitive, true);
    const { season, number } = fixtureState.state.created[0].settings.competitiveRound;
    assert.equal(season, 12);
    assert.equal(number, 1);
    assert.deepEqual(fixtureState.state.errors, []);
  });

  it("host refuses a round past the grace deadline even before it is marked completed", async function () {
    const fixtureState = fixture({
      points: 500,
      openPhaseEndedAt: Date.now() - constants.competitiveHeartGracePeriodMillis,
    });
    const url = await listen(fixtureState);
    const result = await host(url, body);
    assert.equal(result.status, 403);
    assert.equal(result.text, "Competitive is not currently open. You cannot host competitive games at this time.");
    assert.equal(fixtureState.state.created.length, 0);
  });

  it("joining a competitive game is refused below 500 fortune", async function () {
    const fixtureState = fixture({ points: 499 });
    const url = await listen(fixtureState);
    fixtureState.state.games.set("game-1", {
      id: "game-1",
      type: "Mafia",
      port: 3010,
      hostId: "host",
      lobby: "Competitive",
      players: [],
      settings: { ranked: false, competitive: true, guests: false },
    });
    const response = await fetch(`${url}/game-1/connect`, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 400);
    assert.equal(await response.text(), "You need at least 500 fortune to play competitive games.");
    assert.deepEqual(fixtureState.state.errors, []);
  });

  it("joining a competitive game is allowed at exactly 500 fortune", async function () {
    const fixtureState = fixture({ points: 500 });
    const url = await listen(fixtureState);
    fixtureState.state.games.set("game-1", {
      id: "game-1",
      type: "Mafia",
      port: 3010,
      hostId: "host",
      lobby: "Competitive",
      players: [],
      settings: { ranked: false, competitive: true, guests: false },
    });
    const response = await fetch(`${url}/game-1/connect`, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { port: 3010, type: "Mafia", token: "token", hostId: "host" });
    assert.deepEqual(fixtureState.state.errors, []);
  });

  it("spectating a competitive game does not require the fortune", async function () {
    const fixtureState = fixture({ points: 0 });
    const url = await listen(fixtureState);
    fixtureState.state.games.set("game-1", {
      id: "game-1",
      type: "Mafia",
      port: 3010,
      hostId: "host",
      lobby: "Competitive",
      players: [],
      settings: { ranked: false, competitive: true, guests: false },
    });
    const response = await fetch(`${url}/game-1/connect?spectate=true`, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.deepEqual(fixtureState.state.errors, []);
  });
});
