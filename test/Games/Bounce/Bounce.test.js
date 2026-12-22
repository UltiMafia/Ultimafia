require("dotenv").config();
const { expect } = require("chai");
const {
  BounceWorld,
  HEAVY_MASS,
  PLAYER_RADIUS,
} = require("../../../shared/bouncePhysics");
const {
  DEFAULT_MAPS,
  BOUNCE_MODES,
  normalizeMap,
  validateMap,
  encodeMapCode,
  decodeMapCode,
  normalizeMode,
} = require("../../../shared/bounceMaps");
const BounceGame = require("../../../Games/types/Bounce/Game");
const db = require("../../../db/db");
const redis = require("../../../modules/redis");
const User = require("../../../Games/core/User");
const Socket = require("../../../lib/sockets").TestSocket;
const shortid = require("shortid");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function flatMap(overrides = {}) {
  return normalizeMap({
    name: "Flat Test",
    author: "Test",
    width: 1000,
    height: 600,
    gravity: 0,
    spawns: [
      { x: 300, y: 300 },
      { x: 700, y: 300 },
    ],
    shapes: [
      {
        id: "floor",
        type: "rect",
        x: 500,
        y: 550,
        width: 900,
        height: 30,
        bounce: 0.2,
        friction: 0.5,
      },
    ],
    ...overrides,
  });
}

function makeWorld(options = {}) {
  return new BounceWorld({
    map: options.map || flatMap(),
    mode: options.mode || "Classic",
    roundsToWin: options.roundsToWin || 2,
    roundTime: options.roundTime ?? 0,
    players: options.players || [
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ],
  });
}

describe("Games/Bounce", function () {
  describe("map format", function () {
    it("ships default maps with credited original creators", function () {
      expect(DEFAULT_MAPS.length).to.be.greaterThan(3);
      const authors = DEFAULT_MAPS.map((map) => map.author).join(" ");
      expect(authors).to.include("Chaz");
      expect(authors).to.include("JonesReal");
      expect(authors).to.include("Fantao");
      for (const map of DEFAULT_MAPS) {
        expect(validateMap(map).ok).to.equal(true);
        expect(map.spawns.length).to.be.greaterThan(0);
        expect(map.shapes.length).to.be.greaterThan(0);
      }
    });

    it("round-trips a map through its share code", function () {
      const map = flatMap({ name: "Round Trip" });
      const result = decodeMapCode(encodeMapCode(map));
      expect(result.ok).to.equal(true);
      expect(result.map.name).to.equal("Round Trip");
      expect(result.map.shapes.length).to.equal(1);
    });

    it("rejects malformed maps and map codes", function () {
      expect(validateMap({ format: "not-bounce" }).ok).to.equal(false);
      expect(
        validateMap({ format: "bounce-map", version: 1, shapes: [], spawns: [] }).ok
      ).to.equal(false);
      expect(decodeMapCode("BNC1:not-valid-base64").ok).to.equal(false);
    });

    it("normalizes and clamps untrusted map values", function () {
      const map = normalizeMap({
        name: "<script>",
        width: 999999,
        height: 1,
        gravity: 99999,
        spawns: [{ x: -500, y: 99999 }],
        shapes: [
          {
            id: "hack",
            type: "rect",
            x: 0,
            y: 0,
            width: 5000,
            height: 1,
            bounce: 99,
            friction: -5,
          },
          { type: "poly", points: [[0, 0], [1, 0]] },
        ],
      });
      expect(map.width).to.equal(2400);
      expect(map.height).to.equal(360);
      expect(map.gravity).to.equal(1200);
      expect(map.shapes.length).to.equal(1);
      expect(map.shapes[0].width).to.equal(4000);
      expect(map.shapes[0].height).to.equal(4);
      expect(map.shapes[0].bounce).to.equal(1);
      expect(map.shapes[0].friction).to.equal(0);
    });

    it("supports all four bonk.io modes", function () {
      expect(BOUNCE_MODES).to.deep.equal([
        "Classic",
        "Arrows",
        "Death Arrows",
        "Grapple",
      ]);
      expect(normalizeMode("death-arrows")).to.equal("Death Arrows");
      expect(normalizeMode("bogus")).to.equal("Classic");
    });
  });

  describe("physics", function () {
    it("applies gravity and lands a ball on a platform", function () {
      const map = flatMap({ gravity: 380 });
      const world = makeWorld({
        map,
        players: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
      });
      for (let i = 0; i < 90; i++) world.step(1 / 30);
      const a = world.getPlayer("a");
      expect(a.y).to.be.closeTo(550 - 15 - PLAYER_RADIUS, 5);
      expect(a.alive).to.equal(true);
      expect(world.getPlayer("b").y).to.be.closeTo(550 - 15 - PLAYER_RADIUS, 5);
    });

    it("kills a ball that falls off the map", function () {
      const map = flatMap({
        shapes: [
          {
            id: "small",
            type: "rect",
            x: 300,
            y: 400,
            width: 120,
            height: 20,
          },
        ],
        spawns: [
          { x: 300, y: 300 },
          { x: 800, y: 300 },
        ],
      });
      const world = makeWorld({ map, roundsToWin: 1 });
      world.setInput("b", { right: true, up: true });
      for (let i = 0; i < 240 && world.phase === "playing"; i++) {
        world.step(1 / 30);
      }
      expect(world.getPlayer("b").alive).to.equal(false);
      expect(world.phase).to.equal("intermission");
      expect(world.winnerId).to.equal("a");
    });

    it("heavy balls have five times the mass and resist shoves", function () {
      expect(HEAVY_MASS).to.equal(5);
      const map = flatMap({
        spawns: [
          { x: 400, y: 300 },
          { x: 436, y: 300 },
        ],
      });
      const lightWorld = makeWorld({ map });
      const heavyWorld = makeWorld({ map });
      lightWorld.setInput("a", { right: true });
      heavyWorld.setInput("a", { right: true });
      heavyWorld.setInput("b", { heavy: true });
      for (let i = 0; i < 20; i++) {
        lightWorld.step(1 / 30);
        heavyWorld.step(1 / 30);
      }
      expect(heavyWorld.getPlayer("b").x).to.be.lessThan(
        lightWorld.getPlayer("b").x
      );
      expect(heavyWorld.getPlayer("a").vx).to.be.lessThan(
        lightWorld.getPlayer("a").vx
      );
    });

    it("charges and fires arrows that knock opponents back", function () {
      const world = makeWorld({
        map: flatMap({
          spawns: [
            { x: 300, y: 300 },
            { x: 600, y: 300 },
          ],
        }),
        mode: "Arrows",
      });
      world.setInput("a", { special: true, aimX: 1, aimY: 0 });
      for (let i = 0; i < 30; i++) world.step(1 / 30);
      expect(world.getPlayer("a").charge).to.be.greaterThan(0.9);
      world.setInput("a", { special: false, aimX: 1, aimY: 0 });
      world.step(1 / 30);
      const arrows = world.snapshot().arrows;
      expect(arrows.length).to.equal(1);
      expect(arrows[0].vx).to.be.greaterThan(800);
      let hit = false;
      for (let i = 0; i < 60 && world.phase === "playing" && !hit; i++) {
        world.step(1 / 30);
        if (world.drainEvents().some((event) => event.type === "arrowHit")) {
          hit = true;
        }
      }
      expect(hit).to.equal(true);
      expect(world.getPlayer("b").alive).to.equal(true);
      expect(world.getPlayer("b").vx).to.be.greaterThan(20);
    });

    it("death arrows instantly eliminate on hit", function () {
      const world = makeWorld({
        map: flatMap({
          spawns: [
            { x: 300, y: 300 },
            { x: 600, y: 300 },
          ],
        }),
        mode: "Death Arrows",
        roundsToWin: 1,
      });
      world.setInput("a", { special: true, aimX: 1, aimY: 0 });
      for (let i = 0; i < 15; i++) world.step(1 / 30);
      world.setInput("a", { special: false, aimX: 1, aimY: 0 });
      for (let i = 0; i < 90 && world.phase === "playing"; i++) {
        world.step(1 / 30);
      }
      expect(world.getPlayer("b").alive).to.equal(false);
      expect(world.winnerId).to.equal("a");
      expect(world.matchOver).to.equal(true);
    });

    it("grapple attaches to a nearby surface and enemy contact knocks it off", function () {
      const map = flatMap({
        gravity: 100,
        spawns: [
          { x: 500, y: 300 },
          { x: 500, y: 250 },
        ],
        shapes: [
          {
            id: "ceiling",
            type: "rect",
            x: 500,
            y: 80,
            width: 900,
            height: 30,
          },
          {
            id: "floor",
            type: "rect",
            x: 500,
            y: 550,
            width: 900,
            height: 30,
          },
        ],
      });
      const world = makeWorld({ map, mode: "Grapple" });
      world.setInput("a", { special: true });
      for (let i = 0; i < 10; i++) world.step(1 / 30);
      expect(world.getPlayer("a").grapple).to.not.equal(null);
      expect(world.snapshot().players[0].grapple).to.not.equal(null);

      // Move B into A so the grapple is knocked off.
      world.getPlayer("b").x = world.getPlayer("a").x + 20;
      world.getPlayer("b").y = world.getPlayer("a").y;
      world.step(1 / 30);
      expect(world.getPlayer("a").grapple).to.equal(null);
    });

    it("keeps a dynamic platform still when untouched, then rotates it when pushed", function () {
      const map = DEFAULT_MAPS.find((m) => m.id === "classic-chaz");
      expect(map).to.exist;
      const world = makeWorld({
        map,
        roundsToWin: 1,
        players: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
      });
      const body = world.bodies.get("classic-platform");
      expect(body).to.exist;
      expect(body.theta).to.equal(0);
      // Drop a player onto the far right end of the platform.
      world.getPlayer("a").x = 840;
      world.getPlayer("a").y = 300;
      world.getPlayer("a").vy = 280;
      for (let i = 0; i < 45; i++) world.step(1 / 60);
      expect(Math.abs(body.theta)).to.be.greaterThan(0.01);
    });

    it("sweeps the Duck and Cover bus across the arena and bounces it at the walls", function () {
      const map = DEFAULT_MAPS.find(
        (m) => m.id === "duck-and-cover-jonesreal"
      );
      expect(map).to.exist;
      const world = makeWorld({
        map,
        roundsToWin: 1,
        players: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
      });
      const startX = world.snapshot().shapes.bus.x;
      for (let i = 0; i < 60; i++) world.step(1 / 60);
      const movedX = world.snapshot().shapes.bus.x;
      expect(movedX).to.be.greaterThan(startX + 500);
      const body = world.bodies.get("bus");
      expect(body.omega).to.be.greaterThan(0);
      // Run long enough for the bus to reach the off-screen wall and reverse.
      for (let i = 0; i < 60 * 8; i++) world.step(1 / 60);
      expect(body.omega).to.be.lessThan(0);
    });

    it("swings the Overhead sweeper after it is tipped over", function () {
      const map = DEFAULT_MAPS.find((m) => m.id === "overhead-chaz");
      const world = makeWorld({
        map,
        roundsToWin: 1,
        players: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
      });
      const body = world.bodies.get("sweeper");
      expect(body).to.exist;
      for (let i = 0; i < 30; i++) world.step(1 / 60);
      expect(Math.abs(body.theta)).to.be.lessThan(1e-6);
      body.theta = 0.2;
      for (let i = 0; i < 30; i++) world.step(1 / 60);
      expect(body.theta).to.be.greaterThan(0.2);
      expect(Math.abs(body.omega)).to.be.greaterThan(0.05);
    });

    it("rotates both Meridian bars as one body and sinks Climb platforms", function () {
      const meridian = DEFAULT_MAPS.find((m) => m.id === "meridian-fantao");
      const mw = makeWorld({
        map: meridian,
        roundsToWin: 1,
        players: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
      });
      const rotate = mw.bodies.get("meridian-rotate");
      expect(rotate.shapes.length).to.equal(2);
      mw.getPlayer("a").x = 300;
      mw.getPlayer("a").y = 380;
      mw.getPlayer("a").vy = 250;
      for (let i = 0; i < 45; i++) mw.step(1 / 60);
      expect(Math.abs(rotate.theta)).to.be.greaterThan(0.005);
      const left = mw.dynamicTransform(rotate.shapes[0]);
      const right = mw.dynamicTransform(rotate.shapes[1]);
      expect(
        Math.hypot(left.x - 600, left.y - 410)
      ).to.be.closeTo(Math.hypot(right.x - 600, right.y - 410), 1);

      const climb = DEFAULT_MAPS.find((m) => m.id === "climb-fantao");
      const cw = makeWorld({
        map: climb,
        roundsToWin: 1,
        players: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
      });
      const before = cw.snapshot().shapes;
      for (let i = 0; i < 120; i++) cw.step(1 / 60);
      const after = cw.snapshot().shapes;
      expect(after["sinking-floor"].y).to.be.greaterThan(
        before["sinking-floor"].y + 20
      );
      expect(after["sinking-floor"].scale).to.be.lessThan(1);
      expect(after["fall-1"].y).to.be.greaterThan(before["fall-1"].y + 100);
    });

    it("advances rounds and ends the match at the round goal", function () {
      const world = makeWorld({
        map: flatMap({
          shapes: [
            {
              id: "spikes",
              type: "rect",
              x: 600,
              y: 300,
              width: 100,
              height: 40,
              death: true,
            },
          ],
        }),
        roundsToWin: 2,
      });
      // Kill B in round one, then again in round two.
      const killB = () => {
        world.getPlayer("b").x = 600;
        world.getPlayer("b").y = 300;
        world.step(1 / 30);
      };
      killB();
      expect(world.phase).to.equal("intermission");
      expect(world.getPlayer("a").roundWins).to.equal(1);
      for (let i = 0; i < 90 && world.phase === "intermission"; i++) {
        world.step(1 / 30);
      }
      expect(world.phase).to.equal("playing");
      expect(world.round).to.equal(2);
      killB();
      expect(world.matchOver).to.equal(true);
      expect(world.getPlayer("a").roundWins).to.equal(2);
      for (let i = 0; i < 90 && world.phase === "intermission"; i++) {
        world.step(1 / 30);
      }
      expect(world.phase).to.equal("ended");
      expect(world.getLeaderIds()).to.deep.equal(["a"]);
    });
  });

  describe("BounceGame metadata", function () {
    function makeGame(settings = {}) {
      return new BounceGame({
        id: "test",
        hostId: "host",
        isTest: true,
        settings: {
          setup: { total: 2 },
          stateLengths: {},
          mode: "Classic",
          roundsToWin: 3,
          roundTime: 120,
          mapId: "classic-chaz",
          ...settings,
        },
      });
    }

    it("registers as the Bounce game type with a Match state", function () {
      const game = makeGame();
      expect(game.type).to.equal("Bounce");
      expect(game.states.map((state) => state.name)).to.include("Match");
      expect(game.getGameTypeOptions()).to.include({
        mode: "Classic",
        roundsToWin: 3,
        mapId: "classic-chaz",
      });
    });

    it("includes bonk.io and map creator credits in the init payload", function () {
      const game = makeGame({ mapId: "meridian-fantao" });
      const payload = game.getInitPayload();
      expect(payload.credits.bonk).to.include("Chaz");
      expect(payload.credits.bonk).to.include("bonk.io");
      expect(payload.credits.physics).to.include("Box2D");
      expect(payload.credits.map).to.include("Fantao");
      expect(payload.map.name).to.equal("Meridian");
    });

    it("rejects too-small tables on start", async function () {
      const game = makeGame();
      game.players = [];
      let alerted = null;
      game.sendAlert = (message) => {
        alerted = message;
      };
      await game.start();
      expect(alerted).to.include("at least 2 players");
    });
  });

  describe("BounceGame integration", function () {
    it("lets the host set a map in lobby, starts Match, and accepts socket inputs", async function () {
      this.timeout(10000);
      await db.promise;
      await redis.client.flushdbAsync();

      const users = [0, 1].map(
        () =>
          new User({
            id: shortid.generate(),
            socket: new Socket(),
            name: shortid.generate(),
            settings: {},
            isTest: true,
          })
      );

      const setup = {
        id: shortid.generate(),
        name: "Bounce Test",
        gameType: "Bounce",
        total: 2,
        startState: "Match",
        roles: [{ "Bouncer:": 2 }],
        closed: false,
      };

      const game = new BounceGame({
        id: shortid.generate(),
        hostId: users[0].id,
        settings: {
          setup,
          stateLengths: {},
          pregameCountdownLength: 0,
          mode: "Arrows",
          roundsToWin: 2,
          roundTime: 120,
          mapId: "classic-chaz",
          lobby: "Games",
          private: true,
        },
        isTest: true,
      });

      await game.init();
      try {
        await game.userJoin(users[0]);
        expect(game.started).to.not.equal(true);

        const lobbyMap = flatMap({ name: "Lobby Map" });
        users[0].socket.sendToServer("bounceSetMap", {
          mapCode: encodeMapCode(lobbyMap),
        });
        expect(game.activeMap.name).to.equal("Lobby Map");
        const lobbyInit = users[0].socket.clientMessages
          .filter((message) => message.eventName === "bounceInit")
          .pop();
        expect(lobbyInit.data.map.name).to.equal("Lobby Map");

        await game.userJoin(users[1]);
        for (let i = 0; i < 100 && !game.started; i++) await sleep(10);
        expect(game.started).to.equal(true);
        expect(game.getStateName()).to.equal("Match");
        expect(game.world).to.exist;
        expect(game.world.map.name).to.equal("Lobby Map");

        game.stopMatchTicker();
        const hostPlayer = game.players.array()[0];
        users[0].socket.sendToServer("bounceInput", {
          right: true,
          special: true,
          aimX: 1,
          aimY: 0,
        });
        expect(game.world.getPlayer(hostPlayer.id).input.right).to.equal(true);
        expect(game.world.getPlayer(hostPlayer.id).input.special).to.equal(true);

        for (let i = 0; i < 20; i++) game.tickMatch();
        users[0].socket.sendToServer("bounceInput", {
          right: true,
          special: false,
          aimX: 1,
          aimY: 0,
        });
        game.tickMatch();
        const lastState = users[0].socket.clientMessages
          .filter((message) => message.eventName === "bounceState")
          .pop();
        expect(lastState).to.exist;
        expect(lastState.data.mode).to.equal("Arrows");
        expect(lastState.data.arrows.length).to.equal(1);

        // Finish the match and make sure endGame records the result cleanly.
        game.world.roundsToWin = 1;
        const otherPlayer = game.players.array().find(
          (player) => player.id !== hostPlayer.id
        );
        game.world.killPlayer(
          game.world.getPlayer(otherPlayer.id),
          "test"
        );
        for (let i = 0; i < 220 && !game.finished; i++) {
          game.tickMatch();
          await sleep(2);
        }
        expect(game.finished).to.equal(true);
        const winnersMessage = users[0].socket.clientMessages
          .filter((message) => message.eventName === "winners")
          .pop();
        expect(winnersMessage).to.exist;
      } finally {
        await game.cancel();
      }
    });
  });
});
