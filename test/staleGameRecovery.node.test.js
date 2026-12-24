const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Exercise the production functions without opening Redis/Mongo connections.
function loadFunction(file, name, nextName, globals) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf(`async function ${nextName}(`, start);
  return vm.runInNewContext(
    `${source.slice(start, end)}; ${name}`, globals
  );
}

test("leaving a game without a server port clears persisted membership", async () => {
  const cleared = [];
  const leave = loadFunction("modules/gameLoadBalancer.js", "leaveGame", "cancelGame", {
    redis: {
      inGame: async () => "missing",
      getGamePort: async () => null,
      leaveGame: async (...args) => cleared.push(args),
    },
    logger: { error() {} },
  });
  await leave("stuck");
  assert.deepEqual(cleared, [["stuck", "missing"]]);
});

test("a leave request for an old warning does not touch the current game", async () => {
  const leave = loadFunction("modules/gameLoadBalancer.js", "leaveGame", "cancelGame", {
    redis: {
      inGame: async () => "new-game",
      getGamePort: async () => assert.fail("routed leave for the new game"),
    },
    logger: { error() {} },
  });
  await leave("member", "old-game");
});

test("active membership follows the account pointer and excludes postgame before cleanup", async () => {
  const membership = new Map([["member", "first"]]);
  const gameStatus = new Map([
    ["game:first:status", "Open"],
    ["game:second:status", "In Progress"],
    ["game:second:gameState", "Day"],
  ]);
  const getActiveGameId = loadFunction("modules/redis.js", "getActiveGameId", "hostingScheduled", {
    inGame: async (id) => membership.get(id),
    client: { mgetAsync: async (keys) => keys.map(key => gameStatus.get(key)) },
  });

  assert.equal(await getActiveGameId("guest"), null);
  assert.equal(await getActiveGameId("member"), "first");
  membership.set("member", "second");
  assert.equal(await getActiveGameId("member"), "second");
  gameStatus.set("game:second:gameState", "Postgame");
  assert.equal(await getActiveGameId("member"), null);
  membership.set("member", "missing");
  assert.equal(await getActiveGameId("member"), null);
});

test("unresponsive game server rejects and releases the pending leave", async () => {
  const waiting = {};
  let onTimeout;
  const leave = loadFunction("modules/gameLoadBalancer.js", "leaveGame", "cancelGame", {
    redis: { inGame: async () => "gone", getGamePort: async () => "3010" },
    shortid: { generate: () => "timeout" },
    servers: { 3010: { send() {} } },
    waiting,
    process: { env: {} },
    setTimeout: (callback) => { onTimeout = callback; },
    clearTimeout() {},
    logger: { error() {} },
  });
  const result = leave("stuck");
  await new Promise(setImmediate);
  const rejected = assert.rejects(result, /Timeout leaving game/);
  onTimeout();
  await rejected;
  assert.deepEqual(waiting, {});
});

test("Break Game repairs orphan pointers across SCAN pages without clearing other games", async () => {
  const pointers = new Map([
    ["user:stuck:game", "gone"],
    ["user:other:game", "live"],
    ["user:also-stuck:game", "gone"],
  ]);
  const cleared = [];
  const breakGame = loadFunction("modules/redis.js", "breakGame", "setSpectatorCount", {
    getGameInfo: async () => undefined,
    client: {
      scanAsync: async (cursor) => cursor === "0"
        ? ["1", ["user:stuck:game", "user:other:game"]]
        : ["0", ["user:also-stuck:game"]],
      getAsync: async (key) => pointers.get(key),
    },
    leaveGame: async (id) => cleared.push(id),
  });
  await breakGame("gone");
  assert.deepEqual(cleared, ["stuck", "also-stuck"]);
});

test("pregame expiry awaits each removal while the player collection changes", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../Games/core/Game.js"), "utf8");
  const method = source.slice(source.indexOf("  startHostingTimer("), source.indexOf("  getPregameExtensionsLeft()"));
  const timers = [];
  const players = [1, 2, 3];
  const removed = [];
  const game = {
    id: "expiring",
    players,
    createTimer: (name, delay, callback) => timers.push(callback),
    sendAlert() {},
    kickPlayer: async (player) => {
      await Promise.resolve();
      removed.push(player);
      players.splice(players.indexOf(player), 1);
    },
  };
  vm.runInNewContext(`({${method}})`, { games: { expiring: game } }).startHostingTimer.call(game, 1000);
  timers.shift()();
  await timers.shift()();
  assert.deepEqual(removed, [1, 2, 3]);
});

test("Redis leave removes membership and game restrictions with mocked MongoDB", async () => {
  const calls = [];
  const globals = {
    client: {
      getAsync: async () => "gone",
      evalAsync: async (_, count, pointer, roster, gameId, userId) => {
        calls.push(["remove", pointer, roster, gameId, userId]);
        return 1;
      },
    },
    models: { Ban: { deleteMany: (query) => ({
      exec: async () => calls.push(["unban", query.userId, query.type, ...query.gameId.$in]),
    }) } },
    cacheUserPermissions: async (id) => calls.push(["permissions", id]),
  };
  globals.removeGameBans = loadFunction("modules/redis.js", "removeGameBans", "joinGame", globals);
  const leave = loadFunction("modules/redis.js", "leaveGame", "reserveGame", globals);
  await leave("stuck");
  assert.deepEqual(calls, [
    ["remove", "user:stuck:game", "game:gone:players", "gone", "stuck"],
    ["unban", "stuck", "gameAuto", "gone", null],
    ["permissions", "stuck"],
  ]);
});

test("Break Game preserves the original roster for its broken-game record", async () => {
  let saved;
  let deleted;
  const game = { id: "gone", players: ["stuck"], settings: { setup: "setup" } };
  const breakGame = loadFunction("modules/redis.js", "breakGame", "setSpectatorCount", {
    getGameInfo: async () => game,
    client: {
      scanAsync: async () => ["0", ["user:stuck:game"]],
      getAsync: async () => "gone",
    },
    leaveGame: async () => {},
    deleteGame: async (id) => { deleted = id; },
    models: {
      Setup: { findOne: async () => ({ _id: "setup-db-id" }) },
      User: { findOne: () => ({ select: async () => ({ _id: "user-db-id" }) }) },
      Game: function (record) { this.save = async () => { saved = record; }; },
    },
  });
  await breakGame("gone");
  assert.equal(deleted, "gone");
  assert.equal(saved.broken, true);
  assert.equal(saved.id, "gone");
  assert.deepEqual(Array.from(saved.users), ["user-db-id"]);
});

test("a successful server leave clears its timeout", async () => {
  const waiting = {};
  let cleared;
  const leave = loadFunction("modules/gameLoadBalancer.js", "leaveGame", "cancelGame", {
    redis: { inGame: async () => "live", getGamePort: async () => "3010" },
    shortid: { generate: () => "success" },
    servers: { 3010: { send: (_, { requestId }) => waiting[requestId].resolve() } },
    waiting,
    process: { env: {} },
    setTimeout: () => 123,
    clearTimeout: (id) => { cleared = id; },
    logger: { error() {} },
  });
  await leave("user");
  assert.equal(cleared, 123);
  assert.deepEqual(waiting, {});
});

test("overlapping leaves for one account settle independently in reverse order", async () => {
  const { loadModule } = require("./helpers/vmModuleLoader");
  const handlers = {};
  const sent = [];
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
      on(event, handler) { handlers[event] = handler; }
      send(event, data) { sent.push(data.requestId); }
    } },
  });
  const first = leaveGame("member", "old");
  const second = leaveGame("member");
  await new Promise(setImmediate);
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0], sent[1]);
  handlers.gameLeft(sent[1]);
  handlers.gameLeaveError({ requestId: sent[0], userId: "member", error: "closed" });
  await Promise.all([assert.rejects(first, /closed/), second]);
});
