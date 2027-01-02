const { test } = require("node:test");
const assert = require("node:assert/strict");
const bluebird = require("bluebird");
const { loadModule } = require("./helpers/vmModuleLoader");

function loadGameLoadBalancer({ redis, sockets } = {}) {
  const subscriber = { subscribe() {}, on() {} };
  const mockRedis = {
    client: { duplicate: () => subscriber },
    getAllGameServerPorts: async () => [],
    ...redis,
  };
  const mockSockets = sockets || {
    ClientSocket: class {
      constructor() {
        this.handlers = {};
        this.sent = [];
        this.readyState = 1;
      }
      on(event, handler) {
        this.handlers[event] = handler;
      }
      send(event, data) {
        this.sent.push({ event, data });
      }
      terminate() {}
      emit(event, data) {
        this.handlers[event]?.(data);
      }
    },
  };
  return loadModule("modules/gameLoadBalancer.js", {
    "./redis": mockRedis,
    "./logging": () => ({ error() {} }),
    "../lib/sockets": mockSockets,
    "shortid": require("shortid"),
  }, { missing: "empty" });
}

function loadRedisModule({ client, models = {} }) {
  const mockRedis = { createClient: () => client };
  return loadModule("modules/redis.js", {
    bluebird,
    redis: mockRedis,
    shortid: require("shortid"),
    sha1: require("sha1"),
    "../db/models": models,
    "../data/constants": require("../data/constants"),
    "./../lib/Random": require("../lib/Random"),
    "../lib/Utils": require("../lib/Utils"),
    "../lib/dateOnly": require("../lib/dateOnly"),
    "./competitiveTiming": require("../modules/competitiveTiming"),
  }, { missing: "empty" });
}

test("leaving a game without a server port clears persisted membership", async () => {
  const cleared = [];
  const { leaveGame } = loadGameLoadBalancer({
    redis: {
      inGame: async () => "missing",
      getGamePort: async () => null,
      leaveGame: async (...args) => cleared.push(args),
    },
  });
  await leaveGame("stuck");
  assert.deepEqual(cleared, [["stuck", "missing"]]);
});

test("a leave request for an old warning does not touch the current game", async () => {
  const { leaveGame } = loadGameLoadBalancer({
    redis: {
      inGame: async () => "new-game",
      getGamePort: async () => assert.fail("routed leave for the new game"),
    },
  });
  await leaveGame("member", "old-game");
});

test("membership follows the account pointer through postgame until cleanup", async () => {
  const membership = new Map([["member", "first"]]);
  const gameStatus = new Map([
    ["game:first:status", "Open"],
    ["game:second:status", "In Progress"],
    ["game:second:gameState", "Postgame"],
  ]);
  const client = {
    on() {},
    select() {},
    async getAsync(key) {
      if (key.startsWith("user:")) return membership.get(key.slice(5, -5));
      return gameStatus.get(key);
    },
  };
  const { getActiveGameId } = loadRedisModule({ client });

  assert.equal(await getActiveGameId("guest"), null);
  assert.equal(await getActiveGameId("member"), "first");
  membership.set("member", "second");
  assert.equal(await getActiveGameId("member"), "second");
  membership.set("member", "missing");
  assert.equal(await getActiveGameId("member"), null);
});

test("unresponsive game server rejects and releases the pending leave", async () => {
  let socket;
  const sockets = {
    ClientSocket: class {
      constructor() {
        this.handlers = {};
        this.sent = [];
        this.readyState = 1;
        socket = this;
      }
      on(event, handler) {
        this.handlers[event] = handler;
      }
      send(event, data) {
        this.sent.push({ event, data });
      }
      terminate() {}
    },
  };
  const { leaveGame } = loadGameLoadBalancer({
    redis: {
      inGame: async () => "gone",
      getGamePort: async () => "3010",
      getAllGameServerPorts: async () => [3010],
    },
    sockets,
  });
  await new Promise(setImmediate);
  socket.handlers.connected({ leaveRequestIds: true, serverAuthentication: true });

  let onTimeout;
  const realSetTimeout = global.setTimeout;
  const realClearTimeout = global.clearTimeout;
  global.setTimeout = (callback) => {
    onTimeout = callback;
    return 1;
  };
  global.clearTimeout = () => {};
  try {
    const result = leaveGame("stuck");
    await new Promise(setImmediate);
    const sent = socket.sent.find((entry) => entry.event === "leaveGame");
    assert.ok(sent);
    const rejected = assert.rejects(result, /Timeout leaving game/);
    onTimeout();
    await rejected;
  } finally {
    global.setTimeout = realSetTimeout;
    global.clearTimeout = realClearTimeout;
  }
});

test("Break Game repairs orphan pointers across SCAN pages without clearing other games", async () => {
  const pointers = new Map([
    ["user:stuck:game", "gone"],
    ["user:other:game", "live"],
    ["user:also-stuck:game", "gone"],
  ]);
  const deleted = [];
  const removedPlayers = [];
  const client = {
    on() {},
    select() {},
    async getAsync(key) { return pointers.get(key); },
    async delAsync(key) { deleted.push(key); },
    async sremAsync(key, id) { removedPlayers.push([key, id]); },
    async sismemberAsync() { return 0; },
    async scanAsync(cursor) {
      return cursor === "0"
        ? ["1", ["user:stuck:game", "user:other:game"]]
        : ["0", ["user:also-stuck:game"]];
    },
  };
  const models = {
    Ban: { deleteMany: () => ({ exec: async () => {} }) },
    User: {
      findOne: () => ({
        select: async () => null,
      }),
    },
  };
  const { breakGame } = loadRedisModule({ client, models });
  await breakGame("gone");
  assert.deepEqual(deleted, ["user:stuck:game", "user:also-stuck:game"]);
  assert.deepEqual(removedPlayers, [
    ["game:gone:players", "stuck"],
    ["game:gone:players", "also-stuck"],
  ]);
});

test("pregame expiry awaits each removal while the player collection changes", async () => {
  const games = {};
  const Game = loadModule("Games/core/Game.js", {
    "../games": { games, deprecationCheck() {} },
    "../../modules/logging": () => ({ error() {} }),
  }, { missing: "empty" });
  const timers = [];
  const players = [1, 2, 3];
  const removed = [];
  const game = Object.assign(Object.create(Game.prototype), {
    id: "expiring",
    players,
    createTimer: (name, delay, callback) => timers.push(callback),
    sendAlert() {},
    kickPlayer: async (player) => {
      await Promise.resolve();
      removed.push(player);
      players.splice(players.indexOf(player), 1);
    },
  });
  games.expiring = game;
  game.startHostingTimer(1000);
  timers.shift()();
  await timers.shift()();
  assert.deepEqual(removed, [1, 2, 3]);
});

test("Redis leave removes membership and game restrictions with mocked MongoDB", async () => {
  const calls = [];
  const client = {
    on() {},
    select() {},
    async getAsync() { return "gone"; },
    async delAsync(key) { calls.push(["del", key]); },
    async sremAsync(key, id) { calls.push(["srem", key, id]); },
  };
  const models = {
    Ban: {
      deleteMany: (query) => ({
        exec: async () => calls.push(["unban", query.userId, query.type]),
      }),
    },
    User: {
      findOne: (query) => ({
        select: async () => {
          calls.push(["permissions", query.id]);
          return null;
        },
      }),
    },
  };
  const { leaveGame } = loadRedisModule({ client, models });
  await leaveGame("stuck");
  assert.deepEqual(calls, [
    ["del", "user:stuck:game"],
    ["srem", "game:gone:players", "stuck"],
    ["unban", "stuck", "gameAuto"],
    ["permissions", "stuck"],
  ]);
});

test("Break Game preserves the original roster for its broken-game record", async () => {
  let saved;
  let deleted;
  const game = { id: "gone", players: ["stuck"], settings: { setup: "setup" } };
  const values = new Map([
    ["game:gone:type", "Mafia"],
    ["game:gone:port", "3010"],
    ["game:gone:status", "In Progress"],
    ["game:gone:settings", JSON.stringify({ setup: "setup" })],
    ["game:gone:winnersInfo", "{}"],
    ["game:gone:createTime", "1"],
    ["game:gone:startTime", "2"],
  ]);
  const client = {
    on() {},
    select() {},
    async getAsync(key) { return values.get(key) ?? null; },
    async existsAsync() { return 0; },
    async sismemberAsync() { return 1; },
    async smembersAsync(key) { return key === "game:gone:players" ? game.players : []; },
    async scanAsync() { return ["0", ["user:stuck:game"]]; },
    async evalAsync() { return 1; },
    async delAsync() {},
    async sremAsync() {},
  };
  const models = {
    Ban: { deleteMany: () => ({ exec: async () => {} }) },
    User: {
      findOne: (query) => ({
        select: async () => {
          if (query.deleted === false) return null;
          return { _id: "user-db-id" };
        },
      }),
    },
    Setup: { findOne: async () => ({ _id: "setup-db-id" }) },
    Game: function (record) {
      this.save = async () => { saved = record; };
    },
  };
  const { breakGame } = loadRedisModule({ client, models });
  await breakGame("gone");
  assert.equal(saved.broken, true);
  assert.equal(saved.id, "gone");
  assert.deepEqual(Array.from(saved.users), ["user-db-id"]);
});

test("a successful server leave clears its timeout", async () => {
  let socket;
  const sockets = {
    ClientSocket: class {
      constructor() {
        this.handlers = {};
        this.sent = [];
        this.readyState = 1;
        socket = this;
      }
      on(event, handler) { this.handlers[event] = handler; }
      send(event, data) { this.sent.push({ event, data }); }
      terminate() {}
    },
  };
  const { leaveGame } = loadGameLoadBalancer({
    redis: {
      inGame: async () => "live",
      getGamePort: async () => "3010",
      getAllGameServerPorts: async () => [3010],
    },
    sockets,
  });
  await new Promise(setImmediate);
  socket.handlers.connected({ leaveRequestIds: true, serverAuthentication: true });
  // shortid's generated request id is the suffix of the leave request.
  let cleared;
  const realSetTimeout = global.setTimeout;
  const realClearTimeout = global.clearTimeout;
  global.setTimeout = () => 123;
  global.clearTimeout = (id) => { cleared = id; };
  try {
    const pending = leaveGame("user");
    await new Promise(setImmediate);
    const sent = socket.sent.find((entry) => entry.event === "leaveGame");
    assert.ok(sent);
    socket.handlers.gameLeft(sent.data.requestId);
    await pending;
  } finally {
    global.setTimeout = realSetTimeout;
    global.clearTimeout = realClearTimeout;
  }
  assert.equal(cleared, 123);
});

test("overlapping leaves for one account settle independently in reverse order", async () => {
  let socket;
  const { leaveGame } = loadModule("modules/gameLoadBalancer.js", {
    shortid: require("shortid"),
    "./logging": () => ({ error: assert.fail }),
    "./redis": {
      client: { duplicate: () => ({ subscribe() {}, on() {} }) },
      getAllGameServerPorts: async () => [3010],
      inGame: async () => "old",
      getGamePort: async () => 3010,
    },
    "../lib/sockets": { ClientSocket: class {
      constructor() {
        this.handlers = {};
        this.sent = [];
        this.readyState = 1;
        socket = this;
      }
      on(event, handler) { this.handlers[event] = handler; }
      send(event, data) { this.sent.push({ event, data }); }
      terminate() {}
    } },
  });
  await new Promise(setImmediate);
  socket.handlers.connected({ leaveRequestIds: true, serverAuthentication: true });
  const first = leaveGame("member", "old");
  const second = leaveGame("member");
  await new Promise(setImmediate);
  const leaveRequests = socket.sent.filter((entry) => entry.event === "leaveGame");
  assert.equal(leaveRequests.length, 2);
  assert.notEqual(leaveRequests[0].data.requestId, leaveRequests[1].data.requestId);
  socket.handlers.gameLeft(leaveRequests[1].data.requestId);
  socket.handlers.gameLeaveError({ requestId: leaveRequests[0].data.requestId, userId: "member", error: "closed" });
  await Promise.all([assert.rejects(first, /closed/), second]);
});
