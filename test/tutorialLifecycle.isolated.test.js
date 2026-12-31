// Infrastructure-free fixtures: real game classes, socket event handlers and
// loopback WebSocket transport; worker registry and Redis are controlled seams.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once, EventEmitter } = require("node:events");
const WebSocket = require("ws");
const { Server: WebSocketServer } = WebSocket;
const { ServerSocket, TestSocket, stringifyMessage } = require("../lib/sockets");
const { parseArgs, confirmNoListener } = require("../scripts/cleanup-orphan-tutorial");
const setup = require("../Games/core/tutorial/setup");
const paging = require("../routes/gameListPaging");
const minute = 60_000;

function source(relative) {
  return fs.readFileSync(path.join(__dirname, "..", relative), "utf8");
}
function load(relative, dependencies, globals) {
  const module = { exports: {} };
  vm.runInNewContext(source(relative), {
    module, ...globals,
    // Unused imports are inert, not loaded (some would start live services).
    require: name => dependencies[name] || Object.freeze({}),
  }, { filename: relative });
  return module.exports;
}
function fixture() {
  let now = 0;
  const timers = new Set(), games = {}, memberships = new Map(), roster = new Set();
  const events = [], errors = [];
  const clock = {
    setTimeout(fn, delay) {
      const timer = { fn, due: now + delay };
      timers.add(timer);
      return timer;
    },
    clearTimeout: timer => timers.delete(timer),
    setImmediate,
  };
  const tick = (ms) => {
    const target = now + ms;
    while (true) {
      const next = [...timers].filter(t => t.due <= target).sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      now = next.due;
      timers.delete(next);
      next.fn();
    }
    now = target;
  };
  const redis = {
    async createGame(id) { events.push(`create:${id}`); },
    async joinGame(user, id) { roster.add(user); memberships.set(user, id); },
    async leaveGame(user, id) {
      assert.equal(id, "tutorial");
      if (memberships.get(user) === id) memberships.delete(user);
    },
    async deleteGame(id) {
      for (const user of roster) await redis.leaveGame(user, id);
      roster.clear();
      events.push(`delete:${id}`);
    },
  };
  const logger = () => ({ error: e => errors.push(e) });
  const Game = load("Games/core/Game.js", {
    "../games": { games, deprecationCheck: () => events.push(`retire:${Object.keys(games).length}`) },
    "../../modules/redis": redis, "../../modules/logging": logger,
    "../../modules/gameEventLog": { close: () => events.push("log closed") },
  }, clock);
  const Mafia = load("Games/types/Mafia/Game.js", {
    "../../core/Game": Game, "./const/ConversionPhases": load("Games/types/Mafia/const/ConversionPhases.js", {}, clock),
  }, clock);
  const Player = load("Games/core/Player.js", {
    "../../modules/logging": logger,
    "../../modules/gameContext": { run: (_ctx, fn) => fn() },
    "./Utils": { validProp: () => true },
    "./Spam": { rateLimit: () => false, isRepeatedContentSpam: () => false,
      shouldCheckSimilarContent: () => false, normalizeSpeakContent: value => value },
  }, clock);
  const TutorialController = load("Games/core/tutorial/TutorialController.js", {}, clock);
  const game = Object.assign(Object.create(Mafia.prototype), {
    id: "tutorial", type: "Mafia", hostId: "human", tutorialSettings: { storyline: "cop" },
    setup, players: [], spectators: [], timers: {}, timeouts: [], events: new EventEmitter(),
    started: true, isTest: false, meetings: [{ ready: true }], getStateName: () => "Night",
    getGameSetting: () => false, getGameTypeOptions: () => ({}), alivePlayers: () => [],
    startHostingTimer() {},
    async initTutorial() {
      this.tutorial = Object.assign(Object.create(TutorialController.prototype), {
        human: () => this.players[0], game: this, log: [], timeouts: new Set(),
        steps: [{ text: "first" }, { text: "second" }], showHead() {}, sendPhase() {},
      });
    },
    scheduleKudosDisconnect() {}, checkVeg: () => events.push("veg"),
    gotoNextState: () => events.push("advance"),
    getMeeting: () => ({ voting: true, hasJoined: () => true, vote: () => true,
      canSendChat: () => true, speak() {} }),
  });
  games[game.id] = game;
  const playerFor = (socket, id = "human") => {
    const user = { id, socket, isTest: true, disconnect() { this.socket.terminate(); } };
    const player = Object.assign(Object.create(Player.prototype), {
      game, socket, user, isBot: id !== "human", connectionAccountId: id, sendMeeting() {}, applyTextEffect: () => false,
      // Defined on the Mafia Player subclass, not core Player. A role without
      // graveyard participation returns false, so leave() announces nothing.
      requiresGraveyardParticipation: () => false,
    });
    game.players.push(player);
    player.socketListeners();
    return player;
  };
  return { game, Game, games, events, errors, tick, redis, timers, roster, memberships, playerFor };
}

async function wire(server) {
  const connection = once(server, "connection", { signal: AbortSignal.timeout(2000) });
  const client = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  const messages = [];
  client.on("message", value => messages.push(String(value)));
  await once(client, "open", { signal: AbortSignal.timeout(2000) });
  const [raw] = await connection;
  return { socket: new ServerSocket(raw), client, messages };
}
async function signal(client, socket, event, data) {
  const seen = new Promise(resolve => socket.on(event, resolve));
  client.send(stringifyMessage(event, data));
  await seen;
}

describe("Tutorial lifecycle (isolated)", function () {
  let server;
  beforeEach(async () => {
    server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
  });
  afterEach(async () => {
    if (!server) return;
    for (const peer of server.clients) peer.terminate();
    await new Promise(resolve => server.close(resolve));
  });

  it("blocks both phase clocks and all-ready in active and failed/retry tutorials, preserving ordinary Mafia", async () => {
    const f = fixture(), { game } = f;
    await game.init();
    let phaseTimer;
    game.createTimer = (name, delay, callback) => { phaseTimer = { name, delay, callback }; };
    for (const status of [{}, { done: true, failed: true }, null]) {
      game.tutorial = status;
      game.createNextStateTimer({ name: "Night", length: 42 });
      f.Game.prototype.createNextStateTimer.call(game, { length: 42 });
      game.checkAllMeetingsReady();
      assert.equal(phaseTimer, undefined);
      assert.ok(!f.events.includes("advance"));
    }
    game.tutorialSettings = null;
    game.createNextStateTimer({ name: "Night", length: 42 });
    assert.equal(phaseTimer.name, "main");
    assert.equal(phaseTimer.delay, 42);
    phaseTimer.callback();
    assert.deepEqual(f.events.slice(-2), ["advance", "veg"]);
  });

  it("cancels a never-connected lobby in five minutes; preserves an acquired membership", async () => {
    const f = fixture();
    await f.game.init();
    await f.redis.joinGame("bot", "tutorial");
    f.memberships.set("human", "newer-game");
    f.tick(5 * minute - 1);
    assert.equal(f.games.tutorial, f.game);
    f.tick(1);
    await f.game._cancelPromise;
    await new Promise(setImmediate);
    assert.deepEqual([...f.memberships], [["human", "newer-game"]]);
    assert.deepEqual(f.events.slice(-3), ["delete:tutorial", "log closed", "retire:0"]);
    assert.equal(f.timers.size, 0);
    assert.equal(f.game.tutorial.destroyed, true);
    assert.deepEqual(f.errors, []);
  });

  it("uses real close events, ignores a stale callback on reconnect, and expires after the next disconnect", async () => {
    const f = fixture();
    await f.game.init();
    const old = await wire(server);
    const player = f.playerFor(old.socket);
    // A named application packet must not impersonate a transport close.
    await signal(old.client, old.socket, "disconnected");
    assert.equal(f.timers.size, 1);
    const oldClosed = once(old.socket.socket, "close", { signal: AbortSignal.timeout(2000) });
    old.client.close();
    await oldClosed;
    const staleDeadline = f.game._tutorialDisconnectTimer;
    assert.ok(staleDeadline);
    f.tick(4 * minute);
    const next = await wire(server);
    player.setUser({ ...player.user, socket: next.socket });
    old.socket.triggerEvent("disconnected");
    staleDeadline.fn();
    f.tick(minute);
    assert.equal(f.games.tutorial, f.game);
    const nextClosed = once(next.socket.socket, "close", { signal: AbortSignal.timeout(2000) });
    next.client.close();
    await nextClosed;
    f.tick(5 * minute);
    await f.game._cancelPromise;
    assert.equal(f.games.tutorial, undefined);
    assert.equal(f.memberships.size, 0);
    assert.equal(f.timers.size, 0);
    assert.deepEqual(f.errors, []);
  });

  it("counts human Next, Continue, votes and chat, not heartbeat, sync or bots; sends left on idle", async () => {
    const f = fixture();
    await f.game.init();
    const peer = await wire(server);
    f.playerFor(peer.socket);
    const bot = f.playerFor(new TestSocket(), "bot");
    await f.redis.joinGame("bot", "tutorial");
    f.game.tutorial.resync = () => {};
    const initial = f.game._tutorialIdleTimer;
    f.tick(10 * minute);
    await signal(peer.client, peer.socket, "p");
    await signal(peer.client, peer.socket, "tutorialSync");
    bot.socket.sendToServer("tutorialNext");
    assert.equal(f.game._tutorialIdleTimer, initial);
    await signal(peer.client, peer.socket, "tutorialNext");
    assert.notEqual(f.game._tutorialIdleTimer, initial);
    const afterNext = f.game._tutorialIdleTimer;
    f.tick(5 * minute);
    f.game.tutorial.canContinue = true;
    await signal(peer.client, peer.socket, "tutorialContinue");
    assert.notEqual(f.game._tutorialIdleTimer, afterNext);
    const afterContinue = f.game._tutorialIdleTimer;
    f.game.tutorial.story = { freeVote: () => true };
    f.tick(5 * minute);
    await signal(peer.client, peer.socket, "vote", { selection: "target", meetingId: "meeting" });
    assert.notEqual(f.game._tutorialIdleTimer, afterContinue);
    const afterVote = f.game._tutorialIdleTimer;
    f.tick(minute);
    await signal(peer.client, peer.socket, "speak", { content: "I am the Cop", meetingId: "meeting" });
    assert.notEqual(f.game._tutorialIdleTimer, afterVote);
    f.game.tutorial.failed = f.game.tutorial.done = true;
    f.tick(30 * minute - 1);
    assert.equal(f.games.tutorial, f.game);
    const closed = once(peer.client, "close", { signal: AbortSignal.timeout(2000) });
    f.tick(1);
    await closed;
    await f.game._cancelPromise;
    assert.deepEqual(peer.messages, ["left"]);
    assert.equal(peer.socket.listeners.tutorialNext, undefined);
    assert.equal(f.memberships.size, 0);
    assert.equal(f.games.tutorial, undefined);
    assert.equal(f.timers.size, 0);
    assert.deepEqual(f.errors, []);
  });

  it("waits for an in-flight seat write before cleanup and prevents new seats", async () => {
    const f = fixture();
    await f.game.init();
    f.game.currentState = -1;
    f.game.banned = {};
    let release, entered;
    const writing = new Promise(resolve => { entered = resolve; });
    const join = f.redis.joinGame;
    f.redis.joinGame = async (...args) => {
      entered();
      await new Promise(resolve => { release = resolve; });
      await join(...args);
    };
    const seating = f.game.seatPlayer({ id: "bot" }, true);
    await writing;
    const cancel = f.game.cancel();
    assert.equal(f.games.tutorial, f.game);
    release();
    assert.equal(await seating, null);
    assert.equal(await f.game.seatPlayer({ id: "human" }, false), null);
    await cancel;
    assert.equal(f.memberships.size, 0);
    assert.equal(f.games.tutorial, undefined);
  });

  it("cancels through the explicit Leave socket action", async () => {
    const f = fixture();
    await f.game.init();
    const peer = await wire(server);
    f.playerFor(peer.socket);
    const closed = once(peer.client, "close", { signal: AbortSignal.timeout(2000) });
    peer.client.send("leave");
    await closed;
    await f.game._cancelPromise;
    assert.deepEqual(peer.messages, ["left"]);
    assert.equal(f.memberships.size, 0);
    assert.equal(f.timers.size, 0);
    assert.deepEqual(f.errors, []);
  });

  it("clears script and lifecycle timers on normal postgame and on failed setup", async () => {
    const completed = fixture();
    await completed.game.init();
    completed.game.broadcast = () => {};
    completed.game.finished = true;
    const timer = [...completed.timers][0];
    await completed.game.endPostgame();
    assert.equal(completed.timers.size, 0);
    assert.equal(completed.game.tutorial.destroyed, true);
    assert.equal(completed.memberships.size, 0);
    timer.fn();
    assert.equal(completed.game._cancelPromise, undefined);
    assert.deepEqual(completed.errors, []);

    const failed = fixture();
    failed.game.initTutorial = async () => { throw new Error("bot setup failed"); };
    await assert.rejects(failed.game.init(), /bot setup failed/);
    assert.equal(failed.games.tutorial, undefined);
    assert.equal(failed.memberships.size, 0);
    assert.equal(failed.timers.size, 0);
  });

  it("refuses a live worker listener even when it is not in a registry", async () => {
    assert.equal(parseArgs(["game", "host", "3010"]).apply, false);
    assert.throws(() => parseArgs(["game", "host", "03010", "--apply"]));
    await assert.rejects(confirmNoListener(server.address().port), /has a listener/);
  });
});

for (const staff of [true, false]) {
  it(`excludes tutorials before lobby pagination (${staff ? "staff" : "public"})`, async () => {
    const fullSource = source("routes/game.js");
    const start = fullSource.indexOf('router.get("/list",');
    const end = fullSource.indexOf('// New-user tutorial:', start);
    assert.ok(start >= 0 && end > start);
    const live = (id, settings = {}) => ({ id, settings: { setup: "normal", ...settings }, lobby: "Main", players: [] });
    const open = [live("tutorial-open", { tutorial: {}, setup: setup.id }), live("A"), live("B")];
    const inProgress = [live("tutorial-legacy", { setup: setup.id }), live("C")];
    let handler, requestedSetups, skip;
    const doc = id => ({ id, toJSON: () => ({ id }) });
    const finished = { select: () => finished, sort: () => finished, skip: n => { skip = n; return finished; },
      limit: () => finished, populate: () => [doc("D"), doc("E")].slice(skip) };
    vm.runInNewContext(fullSource.slice(start, end), {
      router: { get: (_path, callback) => { handler = callback; } },
      routeUtils: { verifyLoggedIn: async () => staff ? "staff" : null, verifyPermission: async () => true,
        validProp: () => true, scoreGame: () => 0 },
      FINISHED_DEDUPE_SLACK: 5,
      constants: { lobbyPageSize: 2, lobbies: ["Main"] }, isTestingLobby: () => false,
      redis: { getOpenGames: async () => [...open], getOpenPublicGames: async () => [...open],
        getInProgressGames: async () => [...inProgress], getInProgressPublicGames: async () => [...inProgress],
        getGameReservations: async () => [] },
      blocks: { gameBlockedIds: async () => new Set() }, tutorialSetup: setup,
      guestsAllowedInGame: () => false,
      canReviewGame: require("../modules/gameReviewAccess").canReviewGame,
      models: { Setup: { find: criteria => { requestedSetups = [...criteria.id.$in]; return { select: () => [doc("normal")] }; } },
        Game: { find: () => finished } }, gameListPaging: paging,
      logger: { error: error => { throw error; } },
    });
    for (const [page, expected] of [[1, ["A", "B"]], [2, ["C", "D"]]]) {
      let rows;
      await handler({ query: { page, list: "all" } }, { setHeader() {}, send: data => { rows = [...data]; } });
      assert.deepEqual(rows.map(row => row.id), expected);
      assert.deepEqual(requestedSetups, ["normal"]);
    }
    assert.equal(skip, 0);
  });
}
