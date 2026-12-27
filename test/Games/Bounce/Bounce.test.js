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
  ROUND_COUNTDOWN,
} = require("../../../shared/bouncePhysics");
const {
  DEFAULT_MAPS,
  BOUNCE_MODES,
  normalizeMap,
  validateMap,
  encodeMapCode,
  decodeMapCode,
  normalizeMode,
  toNativeMap,
  getShapeTransform,
} = require("../../../shared/bounceMaps");
const { normalizeNativeMap } = require("../../../shared/bonk_native/core/native-map-state");
const {
  ARROW_HALF_WIDTH,
  ARROW_HALF_HEIGHT,
  ARROW_FULL_WIDTH,
  ARROW_FULL_HEIGHT,
  ARROW_SPAWN_OFFSET,
  ARROW_SPEED_BASE,
  ARROW_LIFETIME,
  ARROW_ENERGY_RECHARGE,
} = require("../../../shared/bounceArrow");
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
    seed: options.seed ?? 0,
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

function step(world, ticks) {
  for (let i = 0; i < ticks; i++) world.step();
}

function drawRight(world) {
  step(world, Math.ceil(world.snapshot().players[0].cooldown * 30));
  world.setInput("a", { special: true, right: true });
  step(world, 18);
  world.setInput("a", { special: true });
  step(world, 16);
}

describe("Games/Bounce", function () {
  describe("map format", function () {
    it("ships default maps with credited original creators", function () {
      expect(DEFAULT_MAPS.length).to.be.greaterThan(3);
      const authors = DEFAULT_MAPS.map((map) => map.author).join(" ");
      expect(authors).to.include("Chaz");
      expect(authors).to.include("JonesReal");
      expect(authors).to.include("Fantao");
      expect(authors).to.include("GudStrat");
      expect(authors).to.include("billioninjoe");
      expect(authors).to.include("not pro");
      expect(authors).to.include("kklkkj");
      expect(authors).to.include("jin0412");
      expect(authors).to.include("Grapple 1v1 Pr0");
      const names = DEFAULT_MAPS.map((map) => map.name);
      expect(names).to.not.include.members(["Overhead", "Meridian", "Twin Spin"]);
      expect(names).to.include.members([
        "Snipers' Spot", "Parkour Floors 2", "Weird Death Ball", "Battle for the Swing",
      ]);
      const gang = DEFAULT_MAPS.find((map) => map.name === "Gang Grounds 2.0");
      expect(gang).to.exist;
      expect(gang.nativeMap.physics.ppm).to.equal(10);
      expect(gang.nativeMap.physics.shapes).to.have.length(22);
      expect(gang.nativeMap.physics.bodies).to.have.length(5);
      expect(gang.spawns).to.have.length(6);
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

    it("validates geometry before storage, sharing or simulation", function () {
      const map = flatMap();
      const shape = map.shapes[0];
      const invalid = [
        { shapes: [{ ...shape, type: "other" }] },
        { shapes: [shape, { ...shape }] },
        { shapes: [{ ...shape, id: "__proto__" }] },
        { shapes: [{ ...shape, x: Infinity }] },
        { shapes: [{ ...shape, moving: { period: 0, amplitude: 0 } }] },
        { shapes: [{ ...shape, type: "poly", points: [[1, 2], [1, 2], [3, 4]] }] },
        { shapes: [{ ...shape, type: "poly", points: [[0, 0], [40, 0], [15, 5], [0, 25]] }] },
        { shapes: [{ ...shape, type: "poly", points: [[0, 0], [40, 40], [0, 40], [40, 0]] }] },
        { spawns: Array(17).fill({ x: 90, y: 90 }) },
        { spawns: [null] },
        { spawns: [{ x: 600, y: 970 }] },
        { nativeMap: { physics: { shapes: [] }, spawns: [], s: {} } },
      ];
      for (const override of invalid) {
        expect(validateMap({ ...map, ...override }).ok, JSON.stringify(override)).to.equal(false);
      }
      const poly = { ...shape, type: "poly", points: [[0, 0], [0, 60], [80, 0]] };
      expect(validateMap({ ...map, shapes: [poly] }).map.shapes[0].points)
        .to.deep.equal([...poly.points].reverse());
    });

    it("round-trips every bundled map and preserves its native world when edited", function () {
      for (const map of DEFAULT_MAPS) {
        const copy = decodeMapCode(encodeMapCode(map)).map;
        expect(copy).to.deep.equal(map);
        if (!copy.nativeMap) continue;
        const original = normalizeNativeMap(copy.nativeMap);
        copy.name = "Edited";
        copy.spawns[0].x += 5;
        copy.shapes[0].color = "#ffdd00";
        const updatedRaw = toNativeMap(copy);
        const updated = normalizeNativeMap(updatedRaw);
        const editedFixture = copy.shapes[0].nativeIndex ?? 0;
        expect(updated.bodies).to.deep.equal(original.bodies);
        expect(updated.shapes).to.deep.equal(original.shapes);
        expect(updated.joints).to.deep.equal(original.joints);
        expect(updated.bro).to.deep.equal(original.bro);
        expect(updated.fixtures[editedFixture].f).to.equal(0xffdd00);
        expect(updated.fixtures[editedFixture].sh).to.equal(original.fixtures[editedFixture].sh);
        expect(updatedRaw.capZones).to.deep.equal(copy.nativeMap.capZones || []);
        copy.nativeMap.physics.ppm = 0;
        expect(validateMap(copy).ok).to.equal(false);
      }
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

    it("matches bonk.io arrow size, spawn point, flight rotation and draw rates", function () {
      // The visual rectangle and Box2D fixture share these world-unit sizes:
      // 1 x 0.5 world units, where 1 world unit = playerRadius in display px.
      expect(ARROW_HALF_WIDTH).to.equal(0.5);
      expect(ARROW_HALF_HEIGHT).to.equal(0.25);
      expect(ARROW_FULL_WIDTH).to.equal(ARROW_HALF_WIDTH * 2);
      expect(ARROW_FULL_HEIGHT).to.equal(ARROW_HALF_HEIGHT * 2);
      expect(ARROW_SPAWN_OFFSET).to.equal(1);

      const still = flatMap({
        gravity: 0,
        spawns: [{ x: 360, y: 300 }, { x: 840, y: 300 }],
        shapes: [],
      });
      const world = makeWorld({ map: still, mode: "Arrows" });
      expect(world.snapshot().players[0].energy).to.equal(750);
      step(world, 32);
      expect(world.snapshot().players[0].energy).to.equal(1000);

      // Draw strength rises 1 per 30 Hz tick, reaching full strength in 100 ticks.
      world.setInput("a", { special: true });
      world.step();
      expect(world.discs[0].ds).to.equal(1);
      expect(world.snapshot().players[0].charge).to.equal(0.01);
      step(world, 98);
      expect(world.discs[0].ds).to.equal(99);
      expect(world.snapshot().players[0].charge).to.equal(0.99);
      world.step();
      expect(world.discs[0].ds).to.equal(100);
      expect(world.snapshot().players[0].charge).to.equal(1);

      // The arrow center starts one world radius along the aim vector.
      world.setInput("a", {});
      const shooter = world.snapshot().players[0];
      world.step();
      const fired = world.snapshot();
      const arrow = fired.arrows[0];
      expect(arrow).to.be.an("object");
      expect(arrow.x).to.be.closeTo(shooter.x + shooter.aim.x * shooter.r, 0.05);
      expect(arrow.y).to.be.closeTo(shooter.y + shooter.aim.y * shooter.r, 0.05);
      expect(Math.hypot(arrow.vx, arrow.vy)).to.be.closeTo(
        world.displayScale * (ARROW_SPEED_BASE + 100),
        0.05
      );
      expect(Math.cos(arrow.angle - Math.atan2(arrow.vy, arrow.vx))).to.be.closeTo(1, 0.0001);
      expect(fired.players[0].energy).to.equal(500);
      expect(fired.players[0].cooldown).to.be.closeTo(63 / 30, 1e-9);
      expect(fired.players[0].charge).to.equal(0);

      // Cooldown recharges 8 energy per tick: 63 ticks total, and the arrow
      // finishes its 150 simulated steps.
      const arrowId = arrow.id;
      let flight = 0;
      while (world.snapshot().arrows.some((item) => item.id === arrowId) && flight < 200) {
        world.step();
        flight += 1;
        if (flight === 62) {
          expect(world.snapshot().players[0].energy).to.equal(996);
          expect(world.snapshot().players[0].cooldown).to.be.closeTo(1 / 30, 1e-9);
        }
        if (flight === 63) {
          expect(world.snapshot().players[0].energy).to.equal(1000);
          expect(world.snapshot().players[0].cooldown).to.equal(0);
        }
      }
      expect(ARROW_ENERGY_RECHARGE).to.equal(8);
      expect(flight).to.equal(ARROW_LIFETIME + 1);
      world.dispose();

      // In flight the body's stored angle follows the previous tick's velocity,
      // matching the native rebuild before each Box2D step as gravity bends it.
      const arcMap = flatMap({
        height: 2400,
        spawns: [{ x: 250, y: 300 }, { x: 1000, y: 300 }],
        shapes: [{
          id: "floor", type: "rect", x: 600, y: 2300,
          width: 1100, height: 32, bounce: 0, friction: 0.5,
        }],
      });
      const arcing = makeWorld({ map: arcMap, mode: "Arrows", roundsToWin: 1 });
      step(arcing, 32);
      arcing.setInput("a", { special: true, right: true });
      step(arcing, 18);
      expect(arcing.snapshot().players[0].aimDegrees).to.equal(0);
      arcing.setInput("a", {});
      arcing.step();
      let previous = arcing.snapshot().arrows[0];
      expect(previous).to.be.an("object");
      expect(Math.cos(previous.angle - Math.atan2(previous.vy, previous.vx)))
        .to.be.closeTo(1, 0.0001);
      for (let i = 0; i < 10; i++) {
        arcing.step();
        const next = arcing.snapshot().arrows[0];
        expect(next).to.be.an("object");
        const expected = Math.atan2(previous.vy, previous.vx);
        const diff = Math.atan2(Math.sin(next.angle - expected), Math.cos(next.angle - expected));
        expect(Math.abs(diff)).to.be.lessThan(0.001);
        previous = next;
      }
      arcing.dispose();
    });

    it("charges and fires arrows that knock opponents back", function () {
      const world = makeWorld({ map: arenaMap(), mode: "Arrows" });
      drawRight(world);
      expect(world.getPlayer("a").charge).to.be.greaterThan(0.2);
      world.drainEvents();
      world.setInput("a", {});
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
      drawRight(world);
      world.setInput("a", {});
      for (let i = 0; i < 90 && world.phase === "playing"; i++) {
        world.step(1 / 30);
      }
      expect(world.getPlayer("b").alive).to.equal(false);
      expect(world.winnerId).to.equal("a");
      expect(world.matchOver).to.equal(true);
      world.dispose();
    });

    for (const mode of ["Arrows", "Death Arrows"]) {
      it(`${mode}: only directional buttons rotate aim; cooldown, release and projectile agree`, function () {
        const world = makeWorld({ map: arenaMap(), mode });
        const player = () => world.snapshot().players[0];
        const cooldown = mode === "Arrows" ? 32 : 63;
        expect(player().cooldown).to.equal(cooldown / 30);
        world.setInput("a", { special: true, aimX: 0, aimY: 1 });
        step(world, cooldown - 1);
        expect(player().charge).to.equal(0);
        expect(player().special).to.equal(false);
        expect(player().aim.y).to.equal(-1);
        world.setInput("a", { special: true, left: true });
        step(world, 4);
        expect(world.discs[0].da).to.equal(250);
        world.setInput("a", { special: true, right: true, aimX: -1, aimY: 0 });
        step(world, 22);
        expect(player().aim).to.deep.equal({ x: 1, y: 0 });
        expect(player().energy).to.equal(1000);
        expect(player().charge).to.equal(0.26);
        world.setInput("a", {});
        world.step();
        const [shot] = world.snapshot().arrows;
        expect(shot.vx).to.be.greaterThan(800);
        expect(shot.vy).to.equal(0);
        expect(player().charge).to.equal(0);
        expect(player().cooldown).to.equal(63 / 30);
        expect(player().energy).to.equal(500);
        step(world, 5);
        expect(world.snapshot().arrows.length).to.be.at.most(1);
        world.dispose();
      });
    }

    it("rate-limits client-side aim against instant snaps while honoring legitimate angles", function () {
      const snapped = makeWorld({ map: arenaMap(), mode: "Arrows" });
      step(snapped, Math.ceil(snapped.snapshot().players[0].cooldown * 30));
      // Trying to snap 180 deg instantly is clamped by the leaky-bucket budget.
      snapped.setAim("a", 90);
      expect(Math.abs(snapped.snapshot().players[0].aimDegrees - 270)).to.be.at.most(25.001);
      snapped.dispose();

      // Legitimate continuous rotation over ticks reaches the exact fractional angle.
      const world = makeWorld({ map: arenaMap(), mode: "Arrows" });
      step(world, Math.ceil(world.snapshot().players[0].cooldown * 30));
      world.setInput("a", { special: true, right: true });
      world.setAim("a", 270);
      let angle = 270;
      for (let i = 0; i < 6; i++) {
        angle += 4.9;
        world.step(1 / 30);
        world.setAim("a", angle);
      }
      // Fire at exact angle even while right is still held during RTT.
      world.setInput("a", { right: true });
      world.step(1 / 30);
      const arrow = world.snapshot().arrows[0];
      expect(arrow).to.be.an("object");
      const firedDeg = (Math.atan2(arrow.vy, arrow.vx) * 180) / Math.PI;
      const expected = ((angle % 360) + 360) % 360;
      let diff = (firedDeg - expected + 540) % 360 - 180;
      expect(Math.abs(diff)).to.be.lessThan(0.5);
      expect(world.snapshot().players[0].aimDegrees).to.be.closeTo(expected, 0.01);
      world.dispose();
    });

    it("captures a quick special tap between server ticks", function () {
      const world = makeWorld({ mode: "Arrows" });
      step(world, 32);
      world.setInput("a", { special: true });
      world.setInput("a", {});
      step(world, 2);
      expect(world.snapshot().arrows[0].vy).to.be.lessThan(0);
      world.dispose();
    });

    it("samples short movement, heavy and aim taps once, and lets a held direction take precedence", function () {
      const world = makeWorld({ map: flatMap({ gravity: 0 }), mode: "Arrows" });
      world.setInput("a", { left: true, heavy: true });
      world.setInput("a", {});
      world.step();
      expect(world.getPlayer("a").vx).to.be.lessThan(0);
      expect(world.getPlayer("a").heavy).to.equal(true);
      step(world, 31);
      expect(world.getPlayer("a").heavy).to.equal(false);
      world.setInput("a", { special: true });
      world.step();
      world.setInput("a", { special: true, right: true });
      world.setInput("a", { special: true });
      step(world, 3);
      expect(world.discs[0].da).to.equal(275);
      world.setInput("a", { special: true, right: true });
      world.setInput("a", { special: true, left: true });
      world.step();
      expect(world.discs[0].da).to.equal(270);
      world.dispose();
    });

    it("deals FFA spawns using priority, velocity and native seeded tie breaking", function () {
      const map = flatMap({ spawns: [
        { x: 550, y: 300, priority: 0 },
        { x: 900, y: 300, priority: 12, xv: -3 },
        { x: 150, y: 300, priority: 12, xv: 3 },
      ] });
      const world = makeWorld({ map });
      expect(world.getPlayer("a").x).to.be.closeTo(900, 0.01);
      expect(world.discs[0].xv).to.be.closeTo(-3 / world.ppm, 1e-9);
      expect(world.discs[1].xv).to.be.closeTo(3 / world.ppm, 1e-9);
      const other = makeWorld({ map, seed: 4 });
      expect(other.getPlayer("a").x).to.be.closeTo(150, 0.01);
      world.dispose();
      other.dispose();
    });

    it("uses custom gravity, bounds and kinematic motion in collisions and snapshots", function () {
      const shape = { id: "lift", type: "rect", x: 600, y: 920, width: 950, height: 30,
        moving: { axis: "y", period: 4, amplitude: 120, phase: Math.PI } };
      const map = flatMap({ height: 1200, gravity: 0, shapes: [shape],
        spawns: [{ x: 420, y: 850 }, { x: 780, y: 850 }] });
      const world = makeWorld({ map });
      step(world, 4);
      expect(world.getPlayer("a").vy).to.equal(0);
      step(world, 12);
      expect(world.getPlayer("a").alive).to.equal(true);
      expect(world.getPlayer("a").vy).to.be.lessThan(-20);
      const pose = world.snapshot().shapes.lift;
      expect(pose.y).to.be.closeTo(getShapeTransform(shape, 16 / 30).y, 0.01);
      world.dispose();
    });

    it("keeps fast platforms and moving decorations on their editor paths without speeding up arrows", function () {
      const map = flatMap({ gravity: 0, shapes: [
        { id: "slide", type: "rect", x: 600, y: 670, width: 100, height: 28,
          moving: { axis: "x", period: 0.5, amplitude: 600 } },
        { id: "art", type: "rect", x: 600, y: 550, width: 100, height: 28, decorative: true,
          moving: { axis: "rotate", period: 4, amplitude: 0.5, phase: 1 } },
      ] });
      const world = makeWorld({ map, mode: "Arrows" });
      world.setInput("a", { special: true });
      for (let i = 0; i <= 45; i++) {
        const { shapes, players } = world.snapshot();
        expect(shapes.slide.x).to.be.closeTo(getShapeTransform(map.shapes[0], i / 30).x, 0.01);
        expect(shapes.art.angle).to.be.closeTo(getShapeTransform(map.shapes[1], i / 30).angle, 0.001);
        expect(players[0].energy).to.equal(Math.min(1000, 750 + 8 * i));
        expect(players[0].charge).to.equal(Math.max(0, i - 31) / 100);
        world.step();
      }
      world.dispose();
    });

    it("matches shrinking collision geometry to the displayed frame and resets it after a timed draw", function () {
      const sink = { speed: -50, shrink: 0.3 };
      const map = flatMap({ gravity: 0, shapes: [
        { id: "box", type: "rect", x: 200, y: 710, width: 200, height: 40, sink },
        { id: "disc", type: "circle", x: 600, y: 710, radius: 40, sink },
        { id: "ramp", type: "poly", x: 900, y: 710, points: [[-100, 0], [0, -100], [100, 0]], sink },
      ] });
      const world = makeWorld({ map, roundTime: 1 });
      function check(tick) {
        const scale = 1 - tick * 0.01;
        const { shapes } = world.snapshot();
        const [box, disc, ramp] = world.physics.shapes;
        expect(box.w * world.displayScale).to.be.closeTo(200 * scale, 0.001);
        expect(disc.r * world.displayScale).to.be.closeTo(40 * scale, 0.001);
        expect(ramp.v[1][1] * world.displayScale).to.be.closeTo(-100 * scale, 0.001);
        for (const pose of Object.values(shapes)) {
          expect(pose.scale).to.be.closeTo(scale, 0.001);
          expect(pose.y).to.be.closeTo(710 - 50 * tick / 30, 0.01);
        }
      }
      check(0);
      step(world, 29);
      expect(world.phase).to.equal("playing");
      check(29);
      world.step();
      expect(world.phase).to.equal("intermission");
      expect(world.winnerId).to.equal(null);
      check(30);
      for (let i = 0; i < 90 && world.phase === "intermission"; i++) world.step();
      expect(world.phase).to.equal("countdown");
      check(0);
      for (let i = 0; i < 100 && world.phase === "countdown"; i++) world.step();
      expect(world.phase).to.equal("playing");
      check(0);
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

    it("matches bonk.io grapple hold time, red recharge window and fire threshold", function () {
      const grappleMap = () => normalizeMap({
        name: "Grapple Rate Test",
        author: "Test",
        width: 1200,
        height: 820,
        gravity: 0,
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
        ],
      });
      const world = makeWorld({ map: grappleMap(), mode: "Grapple", roundsToWin: 2 });
      world.setInput("a", { special: true });
      world.step();
      let player = () => world.snapshot().players[0];
      expect(player().grapple).to.not.equal(null);
      expect(player().energy).to.equal(1000);
      expect(player().energy < 500).to.equal(false);

      // Draining 4/tick from 1000 leaves exactly 500 after 125 held ticks;
      // the following tick is below 500, forcing release and zeroing energy.
      for (let tick = 1; tick <= 125; tick++) {
        world.step();
        expect(player().energy).to.equal(1000 - tick * 4);
        expect(player().grapple).to.not.equal(null);
        expect(player().energy < 500).to.equal(false);
      }
      expect(player().energy).to.equal(500);
      world.step();
      expect(player().grapple).to.equal(null);
      expect(player().energy).to.equal(0);
      expect(player().energy < 500).to.equal(true);

      // While holding special, the red (<500) state recharges +3/tick for
      // 166 ticks (ending at 498) and can re-fire on the 167th tick at 501.
      for (let tick = 1; tick <= 166; tick++) {
        world.step();
        expect(player().energy).to.equal(tick * 3);
        expect(player().grapple).to.equal(null);
        expect(player().energy < 500).to.equal(true);
      }
      world.step();
      expect(player().energy).to.equal(501);
      expect(player().energy < 500).to.equal(false);
      expect(player().grapple).to.not.equal(null);
      world.dispose();

      // Full recharge caps at 1000: 0 -> 999 after 333 ticks, 1000 on 334.
      const capped = makeWorld({ map: grappleMap(), mode: "Grapple", roundsToWin: 2 });
      capped.setInput("a", { special: true });
      capped.step();
      for (let tick = 0; tick < 126; tick++) capped.step();
      let cappedPlayer = () => capped.snapshot().players[0];
      expect(cappedPlayer().energy).to.equal(0);
      capped.setInput("a", { special: false });
      for (let tick = 1; tick <= 333; tick++) capped.step();
      expect(cappedPlayer().energy).to.equal(999);
      capped.step();
      expect(cappedPlayer().energy).to.equal(1000);
      capped.step();
      expect(cappedPlayer().energy).to.equal(1000);
      capped.dispose();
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

    it("spawns the new curated maps with their native settings and mechanics", function () {
      const snipers = DEFAULT_MAPS.find((m) => m.id === "snipers-spot-not-pro");
      expect(snipers).to.exist;
      expect(snipers.nativeMap.physics.ppm).to.equal(8);
      expect(snipers.nativeMap.s.nc).to.equal(true);
      expect(snipers.spawns).to.have.length(8);
      const sw = makeWorld({ map: snipers, mode: "Death Arrows", roundsToWin: 1 });
      expect(sw.getPlayer("a").alive).to.equal(true);
      expect(sw.getPlayer("b").alive).to.equal(true);
      sw.dispose();

      const parkour = DEFAULT_MAPS.find((m) => m.id === "parkour-floors-2-kklkkj");
      expect(parkour).to.exist;
      // Fixture 0 is an orphan deleted shape in the authored map; bonk.io
      // never builds it, so it must not render either.
      expect(parkour.shapes.some((shape) => shape.nativeIndex === 0)).to.equal(false);
      expect(parkour.shapes).to.have.length(46);
      expect(parkour.spawns).to.have.length(1);
      expect(parkour.nativeMap.physics.joints).to.have.length(4);
      expect(parkour.nativeMap.capZones).to.have.length(1);
      const pw = makeWorld({ map: parkour, mode: "Grapple", roundsToWin: 1 });
      expect(pw.getPlayer("a").alive).to.equal(true);
      expect(pw.getPlayer("b").alive).to.equal(true);
      pw.dispose();

      const weird = DEFAULT_MAPS.find((m) => m.id === "weird-death-ball-jin0412");
      expect(weird).to.exist;
      expect(weird.nativeMap.capZones).to.have.length(2);
      const ww = makeWorld({ map: weird, mode: "Grapple", roundsToWin: 1 });
      expect(ww.capZones).to.have.length(2);
      ww.dispose();

      const swing = DEFAULT_MAPS.find((m) => m.id === "battle-for-the-swing-grapple-1v1-pro");
      expect(swing).to.exist;
      expect(swing.nativeMap.physics.joints).to.have.length(1);
      expect(swing.spawns).to.have.length(6);
      const bw = makeWorld({ map: swing, roundsToWin: 1 });
      expect(bw.physics.joints).to.have.length(1);
      expect(bw.getPlayer("a").alive).to.equal(true);
      expect(bw.getPlayer("b").alive).to.equal(true);
      bw.dispose();
    });

    it("shrinks and sinks Climb", function () {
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

    it("runs Bonk Prisons verbatim with its bro order, capZones, gates and shape bindings", function () {
      const prisons = DEFAULT_MAPS.find((m) => m.id === "bonk-prisons-gudstrat");
      expect(prisons).to.be.an("object");
      const world = makeWorld({ map: prisons, mode: "Arrows", roundsToWin: 1 });
      expect(world.capZones).to.have.lengthOf(4);
      expect(world.rawNativeMap.physics.bro).to.deep.equal(
        prisons.nativeMap.physics.bro
      );
      const door2Binding = world.shapeBindings.find((b) => b.fixtureIndex === 21);
      expect(door2Binding.shapeId).to.equal("f21");
      expect(prisons.shapes[door2Binding.mapShapeIndex].nativeIndex).to.equal(21);

      const initial = world.snapshot();
      const door1Y0 = world.physics.bodies[2].p[1];
      const door2Y0 = world.physics.bodies[8].p[1];
      const door2SnapY0 = initial.shapes.f21.y;
      const exec1Y0 = world.physics.bodies[9].p[1];
      const exec2Y0 = world.physics.bodies[12].p[1];

      for (let i = 0; i < 150; i++) world.step(1 / 30);
      expect(world.phase).to.equal("playing");
      expect(world.getPlayer("a").alive).to.equal(true);
      expect(world.getPlayer("b").alive).to.equal(true);
      expect(world.physics.bodies[2].p[1]).to.be.closeTo(door1Y0, 1);
      expect(world.physics.bodies[8].p[1]).to.be.closeTo(door2Y0, 1);
      expect(world.physics.bodies[9].p[1]).to.be.closeTo(exec1Y0, 1);
      expect(world.physics.bodies[12].p[1]).to.be.closeTo(exec2Y0, 1);

      world.setInput("a", { right: true });
      for (let i = 0; i < 180; i++) world.step(1 / 30);
      const after = world.snapshot();
      expect(world.physics.bodies[8].p[1]).to.be.greaterThan(door2Y0 + 10);
      expect(after.shapes.f21.y).to.be.greaterThan(door2SnapY0 + 100);
      expect(world.physics.bodies[2].p[1]).to.be.closeTo(door1Y0, 1);
      world.dispose();
    });

    it("shakes when a player hits the Duck and Cover bus", function () {
      const busMap = DEFAULT_MAPS.find((m) => m.id === "duck-and-cover-jonesreal");
      const world = makeWorld({
        map: busMap, mode: "Classic", roundsToWin: 1,
        players: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
      });
      putDiscAtDisplay(world, "a", 600, 610);
      putDiscAtDisplay(world, "b", 900, 300);
      const disc = world.discs[world.getPlayer("a").numericId];
      disc.yv = -5;
      let shakes = [];
      for (let i = 0; i < 3; i++) {
        world.step(1 / 30);
        shakes = shakes.concat(world.drainEvents().filter((event) => event.type === "shake"));
      }
      expect(shakes.length).to.be.greaterThan(0);
      expect(Math.max(...shakes.map((event) => Math.hypot(event.x, event.y)))).to.be.greaterThan(5);
      world.dispose();
    });

    it("keeps Gang Grounds landings quiet even while heavy", function () {
      const map = DEFAULT_MAPS.find((m) => m.id === "gang-grounds-2-billioninjoe");
      for (const heavy of [false, true]) {
        const world = makeWorld({
          map, mode: "Classic", roundsToWin: 1,
          players: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
        });
        step(world, 150);
        world.drainEvents();
        world.setInput("a", { up: true, heavy });
        world.step();
        world.setInput("a", { heavy });
        const shakes = [];
        for (let i = 0; i < 90; i++) {
          world.step();
          shakes.push(...world.drainEvents().filter((event) => event.type === "shake"));
        }
        expect(shakes).to.have.length(0);
        world.dispose();
      }
    });

    it("emits bonk-style impact shake for fast heavy collisions and stays quiet at rest", function () {
      const runtime = (players, heavy) => {
        const map = flatMap({
          spawns: [{ x: 300, y: 300 }, { x: 900, y: 300 }],
          shapes: [{ id: "floor", type: "rect", x: 600, y: 760, width: 1100, height: 32, bounce: 0, friction: 0.5 }],
        });
        const world = makeWorld({ map, players, roundsToWin: 1 });
        putDiscAtDisplay(world, "a", 590, 250);
        putDiscAtDisplay(world, "b", 610, 250);
        const a = world.discs[world.getPlayer("a").numericId];
        const b = world.discs[world.getPlayer("b").numericId];
        a.xv = 10;
        b.xv = -10;
        if (heavy) {
          world.setInput("a", { heavy: true });
          world.setInput("b", { heavy: true });
        }
        const events = [];
        for (let i = 0; i < 12; i++) {
          world.step(1 / 30);
          events.push(...world.drainEvents().filter((event) => event.type === "shake"));
        }
        world.dispose();
        return events;
      };
      const heavyEvents = runtime([
        { id: "a", name: "A" }, { id: "b", name: "B" },
      ], true);
      const normalEvents = runtime([
        { id: "a", name: "A" }, { id: "b", name: "B" },
      ], false);
      expect(heavyEvents.length).to.be.greaterThan(0);
      expect(normalEvents.length).to.be.greaterThan(0);
      const magnitude = (events) => Math.max(...events.map((event) => Math.hypot(event.x, event.y)));
      expect(magnitude(heavyEvents)).to.be.greaterThan(magnitude(normalEvents));
      expect(heavyEvents.every((event) => Number.isFinite(event.x) && Number.isFinite(event.y))).to.equal(true);

      const airborneMap = flatMap({
        spawns: [{ x: 400, y: 560 }, { x: 620, y: 560 }],
        shapes: [{ id: "floor", type: "rect", x: 600, y: 760, width: 1100, height: 32, bounce: 0, friction: 0.5 }],
      });
      const airborne = makeWorld({ map: airborneMap, players: [{ id: "a", name: "A" }, { id: "b", name: "B" }], roundsToWin: 1 });
      putDiscAtDisplay(airborne, "a", 400, 100);
      putDiscAtDisplay(airborne, "b", 620, 100);
      let airborneShakes = 0;
      for (let i = 0; i < 3; i++) {
        airborne.step(1 / 30);
        airborneShakes += airborne.drainEvents().filter((event) => event.type === "shake").length;
      }
      expect(airborneShakes).to.equal(0);
      airborne.dispose();
    });

    it("supports team spawn dealing, team collision immunity and team match scoring", function () {
      const map = flatMap({
        spawns: [
          { x: 400, y: 300, priority: 10, red: true, ffa: true },
          { x: 500, y: 300, priority: 9, red: true, ffa: true },
          { x: 800, y: 300, priority: 10, blue: true, ffa: true },
          { x: 900, y: 300, priority: 9, blue: true, ffa: true },
        ],
        shapes: [{ id: "floor", type: "rect", x: 600, y: 760, width: 1100, height: 32, bounce: 0, friction: 0.5 }],
      });
      const world = new BounceWorld({
        seed: 1, map, mode: "Classic", teams: 2, roundsToWin: 2,
        players: [
          { id: "r1", name: "Red 1" }, { id: "b1", name: "Blue 1" },
          { id: "r2", name: "Red 2" }, { id: "b2", name: "Blue 2" },
        ],
      });
      expect(world.teams).to.deep.equal([2, 3, 2, 3]);
      expect(world.teamsEnabled).to.equal(true);
      expect(world.getPlayer("r1").color).to.equal("#f44336");
      expect(world.getPlayer("b1").color).to.equal("#2196f3");
      expect(world.players.get("r1").x).to.be.within(399.9, 500.1);
      expect(world.players.get("b1").x).to.be.within(799.9, 900.1);
      expect(world.players.get("r2").x).to.be.within(399.9, 500.1);
      expect(world.players.get("b2").x).to.be.within(799.9, 900.1);
      const r1 = world.discs[world.getPlayer("r1").numericId];
      const r2 = world.discs[world.getPlayer("r2").numericId];
      r1.x = r2.x;
      r1.y = r2.y;
      r1.xv = 1;
      r2.xv = -1;
      world.step();
      expect(r1.xv).to.be.greaterThan(0.9);
      expect(r2.xv).to.be.lessThan(-0.9);
      world.killPlayer("b1");
      world.killPlayer("b2");
      world.step();
      expect(world.phase).to.equal("intermission");
      expect(world.winnerTeam).to.equal(2);
      expect(world.teamScores[2]).to.equal(1);
      const roundEnd = world.drainEvents().find((event) => event.type === "roundEnd");
      expect(roundEnd).to.include({ winnerTeam: 2, winnerName: "Red team", score: 1 });
      const snapshot = world.snapshot();
      expect(snapshot.winnerTeam).to.equal(2);
      expect(snapshot.teamScores).to.deep.equal([
        { team: 2, name: "Red", color: "#f44336", score: 1 },
        { team: 3, name: "Blue", color: "#2196f3", score: 0 },
      ]);
      expect(world.getLeaderIds()).to.have.members(["r1", "r2"]);
      world.dispose();
    });

    it("round-trips editor capture zones and team spawn flags into native physics", function () {
      const map = normalizeMap({
        name: "Zones",
        width: 1200,
        height: 820,
        spawns: [
          { x: 300, y: 300, priority: 2, ffa: false, red: true, blue: true, green: false, yellow: false },
          { x: 900, y: 300, priority: 2, ffa: true, red: false, blue: true, green: false, yellow: false },
        ],
        shapes: [{
          id: "zone", type: "rect", x: 600, y: 600, width: 200, height: 100,
          capZone: { name: "Goal", type: 1, time: 2 },
        }],
      });
      expect(validateMap(map).ok).to.equal(true);
      const raw = toNativeMap(map);
      expect(raw.capZones).to.deep.equal([{ n: "Goal", ty: 1, l: 2, i: 0 }]);
      expect(raw.spawns[0]).to.include({ f: false, r: true, b: true, gr: false, ye: false });
      const world = new BounceWorld({
        map, mode: "Classic", teams: 2, seed: 1,
        players: [{ id: "a", name: "A", team: 2 }, { id: "b", name: "B", team: 3 }],
      });
      expect(world.capZones).to.have.length(1);
      expect(world.capZones[0]).to.include({ ty: 1, l: 60, i: 0 });
      expect(world.snapshot().capZones[0]).to.include({ shapeId: "zone", progress: 0 });
      world.dispose();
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

      // Winner can still move during the winner celebration.
      const startX = world.getPlayer("a").x;
      world.setInput("a", { right: true });
      for (let i = 0; i < 10; i++) world.step(1 / 30);
      expect(world.getPlayer("a").x).to.be.greaterThan(startX + 5);

      const intermissionTicks = Math.ceil(ROUND_INTERMISSION * 30) + 2;
      for (let i = 10; i < intermissionTicks; i++) world.step(1 / 30);

      // Resets to starting position and freezes during the 3s countdown, while Heavy still toggles.
      expect(world.phase).to.equal("countdown");
      expect(world.round).to.equal(2);
      const frozenA = { x: world.getPlayer("a").x, y: world.getPlayer("a").y };
      world.setInput("a", { right: true, heavy: true });
      for (let i = 0; i < 10; i++) world.step(1 / 30);
      expect(world.getPlayer("a").x).to.equal(frozenA.x);
      expect(world.getPlayer("a").y).to.equal(frozenA.y);
      expect(world.getPlayer("a").heavy).to.equal(true);
      expect(world.snapshot().countdownLeft).to.be.within(1, 3);
      world.setInput("a", { heavy: false });

      const countdownTicks = Math.ceil(ROUND_COUNTDOWN * 30) + 2;
      for (let i = 10; i < countdownTicks; i++) world.step(1 / 30);
      expect(world.phase).to.equal("playing");
      expect(world.round).to.equal(2);
      killB();
      expect(world.matchOver).to.equal(true);
      expect(world.getPlayer("a").roundWins).to.equal(2);
      for (let i = 0; i < intermissionTicks; i++) world.step(1 / 30);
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
      const game = makeGame({ mapId: "weird-death-ball-jin0412" });
      const payload = game.getInitPayload();
      expect(payload.credits.bonk).to.include("Chaz");
      expect(payload.credits.bonk).to.include("bonk.io");
      expect(payload.credits.physics).to.include("Box2D");
      expect(payload.credits.map).to.include("jin0412");
      expect(payload.map.name).to.equal("Weird Death Ball");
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
        expect(lobbyInit.data.appliedBy).to.equal(game.players.array()[0].id);

        await game.userJoin(users[1]);
        for (let i = 0; i < 100 && !game.started; i++) await sleep(10);
        expect(game.started).to.equal(true);
        expect(game.getStateName()).to.equal("Match");
        expect(
          users[0].socket.clientMessages
            .filter((message) => message.eventName === "state")
            .at(-1)?.data
        ).to.include({ id: 0, name: "Match" });
        expect(game.world).to.exist;
        expect(game.world.map.name).to.equal("Lobby Map");
        expect(users[0].socket.clientMessages.filter((message) => message.eventName === "bounceInit")
          .at(-1).data).not.to.have.property("appliedBy");

        game.stopMatchTicker();
        const hostPlayer = game.players.array()[0];
        const previous = users[0].socket;
        const lateInput = previous.listeners.bounceInput[0];
        const lateDisconnect = previous.listeners.disconnected.at(-1);
        previous.sendToServer("bounceInput", { left: true, special: true });
        const disc = game.world.getPlayer(hostPlayer.id);
        expect([...disc.pendingPresses]).to.have.members(["left", "special"]);
        hostPlayer.setUser({ ...users[0], socket: new Socket() });
        expect(disc.input.left).to.equal(false);
        expect(disc.pendingPresses.size).to.equal(0);
        users[0].socket.sendToServer("bounceInput", {
          right: true,
          special: true,
        });
        lateInput({ left: true });
        lateDisconnect();
        expect(disc.input).to.include({ right: true, left: false, special: true });
        expect(game.history.states[0].extraInfo).not.to.have.property("finalSnapshot");

        for (let i = 0; i < 70; i++) game.tickMatch();
        users[0].socket.sendToServer("bounceInput", {
          right: true,
          special: false,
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
        // endGame() sets game.finished before awaiting async cleanup and
        // broadcasting Postgame/winners, so wait for the Postgame transition.
        const lastPostgameState = () =>
          users[0].socket.clientMessages
            .filter((message) => message.eventName === "state")
            .at(-1)?.data;
        const lastWinnersMessage = () =>
          users[0].socket.clientMessages
            .filter((message) => message.eventName === "winners")
            .at(-1);
        for (
          let i = 0;
          i < 200 &&
          (lastPostgameState()?.id !== -2 || !lastWinnersMessage());
          i++
        ) {
          await sleep(5);
        }
        expect(lastPostgameState()).to.include({ id: -2, name: "Postgame" });
        const winnersMessage = lastWinnersMessage();
        expect(winnersMessage).to.exist;
        const final = game.history.states[-2].extraInfo.finalSnapshot;
        expect(final).to.include({ phase: "ended", mode: "Arrows", winnerId: hostPlayer.id });
        expect(final.players.find((p) => p.id === hostPlayer.id).roundWins).to.equal(1);
        expect(Object.keys(final.shapes)).to.deep.equal(
          game.world.dynamicShapeBindings.map((shape) => shape.shapeId)
        );
        expect(game.spectatorHistory.states[-2].extraInfo.finalSnapshot).to.deep.equal(final);
        expect(hostPlayer.history.states[-2].extraInfo.finalSnapshot).to.deep.equal(final);
      } finally {
        await game.cancel();
      }
    });

    it("omits static shapes from snapshots and skips slow clients when broadcasting state", function () {
      const gang = DEFAULT_MAPS.find((m) => m.id === "gang-grounds-2-billioninjoe");
      const gangWorld = makeWorld({ map: gang });
      expect(Object.keys(gangWorld.snapshot().shapes)).to.deep.equal([]);
      gangWorld.dispose();

      const prisons = DEFAULT_MAPS.find((m) => m.id === "bonk-prisons-gudstrat");
      const prisonsWorld = makeWorld({ map: prisons });
      const shapeKeys = Object.keys(prisonsWorld.snapshot().shapes);
      expect(shapeKeys.length).to.equal(prisonsWorld.dynamicShapeBindings.length);
      expect(shapeKeys.length).to.be.lessThan(prisons.shapes.length);
      expect(shapeKeys).to.include("f21");
      prisonsWorld.dispose();

      const fast = new Socket();
      const slow = new Socket();
      slow.bufferedAmount = 128 * 1024;
      const spec = new Socket();
      const game = new BounceGame({
        id: shortid.generate(),
        settings: {
          setup: {
            id: shortid.generate(),
            name: "Broadcast Test",
            gameType: "Bounce",
            total: 2,
            startState: "Match",
            roles: [{ "Bouncer:": 2 }],
            closed: false,
          },
          stateLengths: {},
          pregameCountdownLength: 0,
        },
        isTest: true,
      });
      const seen = [];
      const wrap = (label, sock) => {
        const orig = sock.sendPrepared.bind(sock);
        sock.sendPrepared = (event, data, msg, opts) => {
          seen.push({ label, msg });
          return orig(event, data, msg, opts);
        };
      };
      wrap("fast", fast);
      wrap("slow", slow);
      wrap("spec", spec);
      game.players = [
        { socket: fast, send: (e, d) => fast.send(e, d) },
        { socket: slow, send: (e, d) => slow.send(e, d) },
      ];
      game.spectators = [{ socket: spec, send: (e, d) => spec.send(e, d) }];
      game.broadcastBounceState({ t: 1, mode: "Classic", shapes: {}, players: [] });
      expect(seen).to.have.lengthOf(3);
      // All recipients receive the exact same pre-serialized string instance.
      expect(seen[0].msg).to.equal(seen[1].msg);
      expect(seen[1].msg).to.equal(seen[2].msg);
      expect(fast.clientMessages).to.have.lengthOf(1);
      expect(spec.clientMessages).to.have.lengthOf(1);
      expect(slow.clientMessages).to.have.lengthOf(0);
    });
  });
});
