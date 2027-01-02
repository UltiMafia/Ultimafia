const assert = require("node:assert/strict");
const MafiaGame = require("../Games/types/Mafia/Game");
const User = require("../Games/core/User");
const { loadModule } = require("./helpers/vmModuleLoader");

describe("Game worker guest admission", function () {
  for (const [name, gamesPlayed, settings, refusal] of [
    ["fresh guest", 0, {}, null],
    ["at-limit guest", 20, {}, /Create an account to keep playing/],
    ["tutorial guest at limit", 20, { tutorial: { storyline: "fixture" } }, null],
    ["competitive guest", 0, { competitive: true }, /Competitive games require an account/],
  ]) {
    it(`handles a ${name} against the live Mafia object`, async function () {
      const errors = [];
      const packets = [];
      const handlers = {};
      let onConnection;
      const originalProcessOn = process.on;
      process.on = function () {
        return process;
      };
      let games;
      try {
        ({ games } = loadModule("Games/games.js", {
          dotenv: { config() {} }, shortid: require("shortid"), "./core/User": User,
          "../db/models": {
            User: { findOne() { return { select() { return this; }, populate() {
              return { toObject: () => ({ id: "guest", name: "Guest", guest: true }) };
            }, lean() { return { guestGamesPlayed: gamesPlayed }; } }; } },
            VanityUrl: { findOne() { return { select: async () => null }; } },
          },
          "../lib/sockets": {
            SocketServer: class { on(_event, cb) { onConnection = cb; } }, setFrameHook() {},
          },
          "../lib/Utils": { remapCustomEmotes() {}, remapCustomStickers() {} },
          "../db/db": { promise: Promise.resolve() },
          "../modules/redis": {
            client: { duplicate: () => ({ async publish() {} }) }, async registerGameServer() {},
            async getAllGames() { return []; }, async inGame() { return false; },
            async gameExists() { return true; }, async authenticateToken() { return "guest"; },
            async getAuthTokenEvidence() { return { gameId: "game", joinMode: "play" }; },
          },
          "../routes/utils": { verifyPermission: async () => true },
          "../data/constants": require("../data/constants"),
          "../modules/logging": () => ({ error: (e) => errors.push(e) }),
          "./core/Utils": {}, axios: {}, "../modules/gameContext": {},
          "../modules/pushNotifications": {}, "../modules/gameEventLog": {},
          "../modules/devApi/policy": { devApiEnabled: () => false },
          "../modules/guestPolicy": {
            ...require("../modules/guestPolicy"), checkGuestNetwork: async () => ({ blocked: false }),
          },
          "../modules/blockedIpRange": { isBlockedIP: () => false },
        }));
        const game = new MafiaGame({ id: "game", hostId: settings.tutorial ? "guest" : "host", settings: {
          setup: { total: 3, roles: [] }, stateLengths: { Day: 1000, Night: 1000 }, ...settings,
        } });
        assert.equal(game.settings, undefined);
        const joins = [];
        game.userJoin = (user, options) => joins.push({ user, options });
        games.game = game;
        await new Promise(setImmediate);
        process.on = originalProcessOn;
        onConnection({ on: (event, fn) => { handlers[event] = fn; }, send: (...packet) => packets.push(packet) });
        await handlers.auth("token");
        assert.ok(packets.some(([event]) => event === "authSuccess"));
        await handlers.join({ gameId: "game" });
        assert.deepEqual(errors.map((error) => error.message), []);
        if (refusal) {
          assert.equal(joins.length, 0);
          assert.match(packets.find(([event]) => event === "error")[1], refusal);
        } else {
          assert.equal(joins.length, 1);
          assert.ok(joins[0].user instanceof User);
          assert.equal(joins[0].options.spectate, false);
        }
      } finally {
        process.on = originalProcessOn;
      }
    });
  }
});
