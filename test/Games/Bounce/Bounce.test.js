require("dotenv").config();
const { expect } = require("chai");
const {
  BounceWorld,
  HEAVY_MASS,
  HEAVY_DENSITY_MULTIPLIER,
  HEAVY_FORCE_MULTIPLIER,
  GRAVITY,
  MOVE_FORCE,
  ROUND_INTERMISSION,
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

const DISPLAY_SCALE = 1200 / 730;
const DISPLAY_CX = 600;
const DISPLAY_CY = 410;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function displayToNative(world, x, y) {
  const rawX = (x - DISPLAY_CX) / DISPLAY_SCALE;
  const rawY = (y - DISPLAY_CY) / DISPLAY_SCALE;
  return {
    x: (rawX + 365) / world.ppm,
    y: (rawY + 250) / world.ppm,
  };
}

function putDiscAtDisplay(world, playerId, x, y) {
  const player = world.getPlayer(playerId);
  const disc = world.discs[player.numericId];
  const pos = displayToNative(world, x, y);
  disc.x = pos.x;
  disc.y = pos.y;
  disc.sx = pos.x;
  disc.sy = pos.y;
  disc.xv = 0;
  disc.yv = 0;
  return disc;
}

function flatMap(overrides = {}) {
  return normalizeMap({
    name: "Flat Test",
    author: "Test",
    width: 1200,
    height: 820,
    gravity: 620,
    spawns: [
      { x: 360, y: 300 },
      { x: 840, y: 300 },
    ],
    shapes: [
      {
        id: "floor",
        type: "rect",
        x: 600,
        y: 760,
        width: 1100,
        height: 32,
        bounce: 0,
        friction: 0.5,
      },
    ],
    ...overrides,
  });
}

function arenaMap(overrides = {}) {
  return flatMap({
    spawns: [
      { x: 400, y: 560 },
      { x: 620, y: 560 },
    ],
    shapes: [
      {
        id: "floor",
        type: "rect",
        x: 600,
        y: 620,
        width: 1100,
        height: 32,
        bounce: 0,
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
      expect(authors).to.include("Official");
      for (const map of DEFAULT_MAPS) {
        expect(validateMap(map).ok).to.equal(true);
        expect(map.spawns.length).to.be.greaterThan(0);
        expect(map.shapes.length).to.be.greaterThan(0);
      }
    });

    it("bundles exact decoded native bonk geometry for Duck and Cover and friends", function () {
      const duck = DEFAULT_MAPS.find(
        (map) => map.id === "duck-and-cover-jonesreal"
      );
      expect(duck).to.exist;
      expect(duck.nativeMap).to.exist;
      expect(duck.nativeMap.physics.ppm).to.equal(10);
      expect(duck.nativeMap.physics.shapes.length).to.equal(9);
      expect(duck.nativeMap.physics.joints[0].aa[1]).to.equal(9930);
      const classic = DEFAULT_MAPS.find((map) => map.id === "classic-chaz");
      expect(classic.shapes[0].type).to.equal("rect");
      expect(classic.shapes[0].width).to.equal(646);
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

  describe("bonk.io identical physics", function () {
    it("uses bonk.io's native constants and 30 Hz simulation", function () {
      expect(GRAVITY).to.equal(20);
      expect(MOVE_FORCE).to.equal(12);
      expect(HEAVY_DENSITY_MULTIPLIER).to.equal(3.7);
      expect(HEAVY_FORCE_MULTIPLIER).to.equal(0.7);
      expect(HEAVY_MASS).to.equal(1 + 3.7);
      const world = makeWorld();
      world.step(1 / 30);
      expect(world.snapshot().t).to.be.closeTo(1 / 30, 1e-9);
      world.dispose();
    });

    it("applies gravity and lands on a platform without falling through", function () {
      const world = makeWorld({ map: flatMap() });
      const startY = world.getPlayer("a").y;
      let maxY = startY;
      for (let i = 0; i < 90; i++) {
        world.step(1 / 30);
        maxY = Math.max(maxY, world.getPlayer("a").y);
      }
      const floorTop = 760 - 16;
      const radius = world.displayScale;
      expect(startY).to.be.closeTo(300, 0.1);
      expect(maxY).to.be.greaterThan(startY + 200);
      expect(maxY).to.be.at.most(floorTop - radius + 3);
      expect(world.getPlayer("a").alive).to.equal(true);
      world.dispose();
    });

    it("cannot fly: holding up in midair still falls", function () {
      const world = makeWorld({ map: flatMap() });
      const startY = world.getPlayer("a").y;
      world.setInput("a", { up: true });
      let minY = startY;
      for (let i = 0; i < 60; i++) {
        world.step(1 / 30);
        const player = world.getPlayer("a");
        if (player && player.alive) minY = Math.min(minY, player.y);
      }
      const after = world.getPlayer("a");
      expect(minY).to.be.at.least(startY - 1);
      expect(after.alive).to.equal(true);
      expect(after.y).to.be.greaterThan(startY + 100);
      world.dispose();
    });

    it("jumps from the ground but cannot sustain altitude", function () {
      const map = flatMap({
        spawns: [
          { x: 400, y: 620 },
          { x: 800, y: 620 },
        ],
      });
      const world = makeWorld({ map });
      for (let i = 0; i < 10; i++) world.step(1 / 30);
      const groundY = world.getPlayer("a").y;
      world.setInput("a", { up: true });
      let minY = groundY;
      let maxRise = 0;
      for (let i = 0; i < 120; i++) {
        world.step(1 / 30);
        const player = world.getPlayer("a");
        minY = Math.min(minY, player.y);
        maxRise = Math.max(maxRise, groundY - player.y);
      }
      expect(groundY - minY).to.be.greaterThan(25);
      expect(maxRise).to.be.lessThan(200);
      expect(world.getPlayer("a").alive).to.equal(true);
      world.dispose();
    });

    it("heavy mode adds 3.7x density at full energy and slows acceleration", function () {
      const map = flatMap({
        spawns: [
          { x: 300, y: 300 },
          { x: 900, y: 300 },
        ],
      });
      const light = makeWorld({ map });
      const heavy = makeWorld({ map });
      light.setInput("a", { right: true });
      heavy.setInput("a", { right: true, heavy: true });
      for (let i = 0; i < 15; i++) {
        light.step(1 / 30);
        heavy.step(1 / 30);
      }
      expect(heavy.getPlayer("a").vx).to.be.lessThan(
        light.getPlayer("a").vx * 0.5
      );
      expect(heavy.discs[0].energy).to.equal(1000 - 15 * 10);
      light.dispose();
      heavy.dispose();
    });

    it("charges and fires arrows that knock opponents back", function () {
      const world = makeWorld({ map: arenaMap(), mode: "Arrows" });
      world.setInput("a", { special: true, aimX: 1, aimY: 0 });
      for (let i = 0; i < 65; i++) world.step(1 / 30);
      expect(world.getPlayer("a").charge).to.be.greaterThan(0.2);
      world.drainEvents();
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
      world.dispose();
    });

    it("death arrows instantly eliminate on hit", function () {
      const world = makeWorld({
        map: arenaMap(),
        mode: "Death Arrows",
        roundsToWin: 1,
      });
      world.setInput("a", { special: true, aimX: 1, aimY: 0 });
      for (let i = 0; i < 65; i++) world.step(1 / 30);
      world.setInput("a", { special: false, aimX: 1, aimY: 0 });
      for (let i = 0; i < 90 && world.phase === "playing"; i++) {
        world.step(1 / 30);
      }
      expect(world.getPlayer("b").alive).to.equal(false);
      expect(world.winnerId).to.equal("a");
      expect(world.matchOver).to.equal(true);
      world.dispose();
    });

    it("grapple attaches to a nearby surface and enemy contact knocks it off", function () {
      const map = normalizeMap({
        name: "Grapple Test",
        author: "Test",
        width: 1200,
        height: 820,
        gravity: 620,
        spawns: [
          { x: 500, y: 400 },
          { x: 900, y: 400 },
        ],
        shapes: [
          {
            id: "ceiling",
            type: "rect",
            x: 500,
            y: 220,
            width: 900,
            height: 30,
          },
          {
            id: "floor",
            type: "rect",
            x: 500,
            y: 700,
            width: 900,
            height: 30,
          },
        ],
      });
      const world = makeWorld({ map, mode: "Grapple" });
      world.setInput("a", { special: true });
      for (let i = 0; i < 3; i++) world.step(1 / 30);
      expect(world.getPlayer("a").grapple).to.not.equal(null);
      expect(world.snapshot().players[0].grapple).to.not.equal(null);

      const aDisc = world.discs[world.getPlayer("a").numericId];
      const bDisc = world.discs[world.getPlayer("b").numericId];
      bDisc.x = aDisc.x;
      bDisc.y = aDisc.y + 1;
      bDisc.xv = 0;
      bDisc.yv = 0;
      world.step(1 / 30);
      expect(world.getPlayer("a").grapple).to.equal(null);
      world.dispose();
    });

    it("rotates a pushed pinned platform and keeps an untouched one still", function () {
      const map = DEFAULT_MAPS.find((m) => m.id === "classic-chaz");
      expect(map).to.exist;
      const world = makeWorld({
        map,
        roundsToWin: 1,
      });
      const initial = world.snapshot().shapes["classic-platform"];
      putDiscAtDisplay(world, "a", 800, 300);
      const disc = world.discs[world.getPlayer("a").numericId];
      disc.yv = 5;
      for (let i = 0; i < 60; i++) world.step(1 / 30);
      const after = world.snapshot().shapes["classic-platform"];
      expect(Math.abs(after.angle - initial.angle)).to.be.greaterThan(0.02);
      expect(after.x).to.be.closeTo(initial.x, 0.01);
      expect(after.y).to.be.closeTo(initial.y, 0.01);
      world.dispose();
    });

    it("sweeps the Duck and Cover bus on its 9,930-unit arm and bounces it", function () {
      const map = DEFAULT_MAPS.find(
        (m) => m.id === "duck-and-cover-jonesreal"
      );
      expect(map).to.exist;
      const world = makeWorld({ map, roundsToWin: 1 });
      const startX = world.snapshot().shapes.f0.x;
      let minX = startX;
      let maxX = startX;
      let sawPositive = false;
      let sawNegative = false;
      for (let i = 0; i < 180; i++) {
        world.step(1 / 30);
        const x = world.snapshot().shapes.f0.x;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        const av = world.physics.bodies[0].av;
        if (av > 0.01) sawPositive = true;
        if (av < -0.01) sawNegative = true;
      }
      expect(maxX).to.be.greaterThan(startX + 500);
      expect(sawPositive).to.equal(true);
      expect(sawNegative).to.equal(true);
      world.dispose();
    });

    it("swings the Overhead sweeper from gravity after it is tipped", function () {
      const map = DEFAULT_MAPS.find((m) => m.id === "overhead-chaz");
      const world = makeWorld({ map, roundsToWin: 1 });
      for (let i = 0; i < 30; i++) world.step(1 / 60);
      expect(Math.abs(world.physics.bodies[1].a)).to.be.lessThan(1e-6);
      world.physics.bodies[1].a = 0.2;
      for (let i = 0; i < 30; i++) world.step(1 / 30);
      expect(world.physics.bodies[1].a).to.be.greaterThan(0.2);
      expect(Math.abs(world.physics.bodies[1].av)).to.be.greaterThan(0.05);
      world.dispose();
    });

    it("rotates both Meridian bars as one body and shrinks/sinks Climb", function () {
      const meridian = DEFAULT_MAPS.find((m) => m.id === "meridian-fantao");
      const mw = makeWorld({ map: meridian, roundsToWin: 1 });
      const beforeL = mw.snapshot().shapes.f0;
      const beforeR = mw.snapshot().shapes.f1;
      mw.physics.bodies[0].av = 0.8;
      for (let i = 0; i < 15; i++) mw.step(1 / 30);
      const after = mw.snapshot();
      expect(after.shapes.f0.angle).to.be.closeTo(after.shapes.f1.angle, 0.001);
      expect(Math.abs(after.shapes.f0.angle)).to.be.greaterThan(0.05);
      const distanceBefore = Math.hypot(
        beforeL.x - beforeR.x,
        beforeL.y - beforeR.y
      );
      const distanceAfter = Math.hypot(
        after.shapes.f0.x - after.shapes.f1.x,
        after.shapes.f0.y - after.shapes.f1.y
      );
      expect(distanceAfter).to.be.closeTo(distanceBefore, 1);
      mw.dispose();

      const climb = DEFAULT_MAPS.find((m) => m.id === "climb-fantao");
      const cw = makeWorld({ map: climb, roundsToWin: 1 });
      const climbBefore = cw.snapshot().shapes.f0;
      for (let i = 0; i < 120; i++) cw.step(1 / 30);
      const climbAfter = cw.snapshot().shapes.f0;
      expect(climbAfter.y).to.be.greaterThan(climbBefore.y + 20);
      expect(climbAfter.scaleX).to.be.lessThan(0.95);
      expect(climbAfter.scaleY).to.be.closeTo(1, 0.001);
      cw.dispose();
    });

    it("kills a disc on lethal maps, advances rounds and ends the match", function () {
      const map = flatMap({
        spawns: [
          { x: 400, y: 300 },
          { x: 800, y: 300 },
        ],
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
      });
      const world = makeWorld({ map, roundsToWin: 2 });
      const killB = () => {
        putDiscAtDisplay(world, "b", 600, 300);
        world.step(1 / 30);
      };
      killB();
      expect(world.phase).to.equal("intermission");
      expect(world.getPlayer("b").alive).to.equal(false);
      expect(world.getPlayer("a").roundWins).to.equal(1);
      const ticks = Math.ceil(ROUND_INTERMISSION * 30) + 2;
      for (let i = 0; i < ticks; i++) world.step(1 / 30);
      expect(world.phase).to.equal("playing");
      expect(world.round).to.equal(2);
      killB();
      expect(world.matchOver).to.equal(true);
      expect(world.getPlayer("a").roundWins).to.equal(2);
      for (let i = 0; i < ticks; i++) world.step(1 / 30);
      expect(world.phase).to.equal("ended");
      expect(world.getLeaderIds()).to.deep.equal(["a"]);
      world.dispose();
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

        for (let i = 0; i < 70; i++) game.tickMatch();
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
