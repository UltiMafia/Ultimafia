// Exact bonk.io physics simulation for UltiMafia Bounce.
//
// This module does not implement its own force/clipping solver. Every tick it
// calls the vendored bonk.io Box2D fork and native Classic world (see
// shared/bonk_native/) with the exact bonk.io constants:
//   gravity 20, 30 Hz fixed tick, movement force 12 (20 when map fly is on),
//   jump velocity -10 on ground raycast, heavy force x0.7 and density
//   +3.7*energy, disc density 1/pi, friction 0.001337, restitution 0.95,
//   linear damping 0.01, angular damping 3.4, solver 2/6 (low quality) or
//   15/15 (high quality), warm starting off.
// The server only schedules 30 Hz native ticks and maps snapshots into the
// 1200x820 arena canvas; the client renders at 60 FPS with interpolation.

const {
  normalizeMap,
  normalizeMode,
  toNativeMap,
  DISPLAY_SCALE,
  DEFAULT_GRAVITY,
  TEAM_NAMES,
  TEAM_COLORS,
  normalizeTeams,
  nativeGeometry,
  getShapeTransform,
} = require("./bounceMaps");
const {
  createNativeClassicWorld,
  createNativeClassicCapZones,
  ARROW_ENERGY_RECHARGE,
} = require("./bonk_native/core/native-classic-world");
const { dealNativeSpawns } = require("./bonk_native/core/native-spawns");
const {
  normalizeNativeMap,
  cloneNativeMapPhysics,
} = require("./bonk_native/core/native-map-state");

const NATIVE_TPS = 30;
const NATIVE_DT = 1 / NATIVE_TPS;
// b2Settings.b2_maxTranslation, in metres per solver step.
const MAX_TRANSLATION = 2;
const GRAVITY = 20;
const MOVE_FORCE = 12;
const FLY_FORCE = 20;
const HEAVY_FORCE_MULTIPLIER = 0.7;
const HEAVY_DENSITY_MULTIPLIER = 3.7;
const PLAYER_RADIUS = 1;
const HEAVY_MASS = 1 + HEAVY_DENSITY_MULTIPLIER;
const BASE_PLAYER_MASS = 1;
const ROUND_INTERMISSION = 2.4;
const ROUND_COUNTDOWN = 3;
const AIM_MAX_DEG_PER_SEC = 165; // 150 deg/s + 10% clock jitter slack
const AIM_BURST_SLACK_DEG = 25;
const PLAYER_COLORS = [
  "#4386f7",
  "#d12f2f",
  "#52b74a",
  "#f1c40f",
  "#9b59b6",
  "#e67e22",
  "#1abc9c",
  "#e84393",
];

const MODE_TO_NATIVE = {
  Classic: "b",
  Arrows: "ar",
  "Death Arrows": "ard",
  Grapple: "sp",
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function displayToNativeForMap(map, geometry, wx, wy, ppm) {
  const rawX = (wx - map.width / 2) / DISPLAY_SCALE;
  const rawY = (wy - map.height / 2) / DISPLAY_SCALE;
  return {
    x: (rawX + geometry.cx) / ppm,
    y: (rawY + geometry.cy) / ppm,
  };
}

function nativeToDisplayForMap(map, geometry, nx, ny, ppm) {
  const rawX = nx * ppm - geometry.cx;
  const rawY = ny * ppm - geometry.cy;
  return {
    x: map.width / 2 + rawX * DISPLAY_SCALE,
    y: map.height / 2 + rawY * DISPLAY_SCALE,
  };
}

class BounceWorld {
  constructor(options = {}) {
    this.map = normalizeMap(options.map);
    this.mode = normalizeMode(options.mode);
    this.nativeMode = MODE_TO_NATIVE[this.mode] || "b";
    this.roundsToWin = clamp(
      Math.floor(Number(options.roundsToWin) || 3),
      1,
      20
    );
    this.roundTime = Math.max(0, Number(options.roundTime) || 0);
    this.tick = 0;
    this.time = 0;
    this.roundClock = 0;
    this.round = 1;
    this.phase = "playing";
    this.winnerId = null;
    this.matchOver = false;
    this.intermissionTimer = 0;
    this.countdownTimer = 0;
    this.roundTimeLeft = this.roundTime || Infinity;
    this.events = [];
    this.shake = { x: 0, y: 0 };
    this.projectiles = [];
    this.players = new Map();
    this.numericToId = new Map();
    this.idToNumeric = new Map();
    this.spawnSeed = options.seed ?? Math.floor(Math.random() * 0x100000000);
    this.geometry = nativeGeometry(this.map);
    this.world = createNativeClassicWorld({
      gravity: GRAVITY * this.map.gravity / DEFAULT_GRAVITY,
      width: this.geometry.width,
      height: this.geometry.height,
    });

    this.rawNativeMap = toNativeMap(this.map);
    this.basePhysics = normalizeNativeMap(this.rawNativeMap, {
      authored: true,
    });
    this.ppm = this.basePhysics.ppm;
    this.displayScale = this.ppm * DISPLAY_SCALE;
    this.spawns = this.rawNativeMap.spawns.map((spawn) => ({
      x: (spawn.x + this.geometry.cx) / this.ppm,
      y: (spawn.y + this.geometry.cy) / this.ppm,
      xv: (Number(spawn.xv) || 0) / this.ppm,
      yv: (Number(spawn.yv) || 0) / this.ppm,
      priority: spawn.priority,
      ffa: spawn.f !== false, red: !!spawn.r, blue: !!spawn.b,
      green: !!spawn.gr, yellow: !!spawn.ye,
    }));
    this.nativeSettings = {
      respawn: Boolean(this.rawNativeMap.s && this.rawNativeMap.s.re),
      noCollision: Boolean(this.rawNativeMap.s && this.rawNativeMap.s.nc),
      fly: Boolean(this.rawNativeMap.s && this.rawNativeMap.s.fl),
      quality: this.rawNativeMap.s && this.rawNativeMap.s.pq === 2 ? 2 : 1,
    };
    this.shapeBindings = this.buildShapeBindings();
    this.movingShapes = this.shapeBindings.filter(({ mapShapeIndex }) => {
      const shape = this.map.shapes[mapShapeIndex];
      return shape && (shape.moving || shape.sink);
    });
    const rawBodies = this.rawNativeMap.physics?.bodies || [];
    const rawShapes = this.rawNativeMap.physics?.shapes || [];
    this.dynamicShapeBindings = this.shapeBindings.filter(({ mapShapeIndex, bodyIndex, shapeIndex }) => {
      const body = rawBodies[bodyIndex];
      const shape = rawShapes[shapeIndex];
      const authored = this.map.shapes[mapShapeIndex];
      return Boolean(
        (body?.s && body.s.type !== "s") ||
        authored?.moving ||
        authored?.sink ||
        (shape?.sk && shape.type !== "po")
      );
    });
    this.capZones = this.createCapZones();

    const roster = Array.isArray(options.players) ? options.players : [];
    const explicitTeamMax = roster.reduce((max, entry) => {
      const team = Number(entry.team);
      return Number.isInteger(team) && team >= 2 && team <= 5 ? Math.max(max, team) : max;
    }, 0);
    const requestedTeamCount = normalizeTeams(options.teams) ||
      (options.teamsEnabled ? 2 : 0);
    this.teamCount = requestedTeamCount >= 2
      ? requestedTeamCount
      : explicitTeamMax >= 2
        ? Math.min(4, explicitTeamMax - 1)
        : 0;
    this.teamsEnabled = this.teamCount >= 2;
    const teamFor = (entry, index) => {
      if (!this.teamsEnabled) return 1;
      const explicit = Number(entry.team);
      if (Number.isInteger(explicit) && explicit >= 2 && explicit <= 5) return explicit;
      return 2 + (index % this.teamCount);
    };
    roster.forEach((entry, index) => {
      const id = String(entry.id);
      const numericId = index;
      const team = teamFor(entry, index);
      const player = {
        id,
        numericId,
        team,
        name: String(entry.name || `Player ${index + 1}`),
        color: entry.color || (this.teamsEnabled ? TEAM_COLORS[team] : PLAYER_COLORS[index % PLAYER_COLORS.length]),
        r: this.displayScale,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        alive: true,
        removed: false,
        heavy: false,
        charge: 0,
        energy: 1000,
        aimDegrees: 270,
        grapple: null,
        roundWins: 0,
        pendingPresses: new Set(),
        input: {
          up: false,
          down: false,
          left: false,
          right: false,
          heavy: false,
          special: false,
        },
      };
      this.players.set(id, player);
      this.numericToId.set(numericId, id);
      this.idToNumeric.set(id, numericId);
    });

    this.maxNumericId = roster.length - 1;
    this.teams = roster.map((entry, index) => teamFor(entry, index));
    this.teamScores = {};
    for (const player of this.players.values()) this.teamScores[player.team] = 0;
    this.teamIds = Array.from(new Set(this.teams)).sort((a, b) => a - b);
    this.winnerTeam = null;
    this.roundTeams = new Set(this.teamIds);
    this.balances = new Array(roster.length).fill(0);
    this.knownPlayerIds = Array.from({ length: roster.length }, (_, i) => i);
    this.startRound();
  }

  buildShapeBindings() {
    const physics = this.rawNativeMap.physics || {};
    const rawFixtures = physics.fixtures || [];
    const rawShapes = physics.shapes || [];
    const rawBodies = physics.bodies || [];
    const ownerByFixture = new Map();
    rawBodies.forEach((body, bodyIndex) => {
      for (const fixtureIndex of body?.fx || []) {
        ownerByFixture.set(fixtureIndex, bodyIndex);
      }
    });
    const mapIndexByNative = new Map();
    const usedMapIndices = new Set();
    if (this.map.nativeMap) {
      this.map.shapes.forEach((entry, index) => {
        if (entry?.nativeIndex !== undefined && !mapIndexByNative.has(entry.nativeIndex)) {
          mapIndexByNative.set(entry.nativeIndex, index);
        }
      });
    }
    const bindings = [];
    let nextExtraIndex = 0;
    const takeExtraMapIndex = () => {
      while (nextExtraIndex < this.map.shapes.length && usedMapIndices.has(nextExtraIndex)) {
        nextExtraIndex += 1;
      }
      if (nextExtraIndex >= this.map.shapes.length) return -1;
      const idx = nextExtraIndex;
      usedMapIndices.add(idx);
      nextExtraIndex += 1;
      return idx;
    };
    rawFixtures.forEach((fixture, fixtureIndex) => {
      if (!fixture) return;
      const shape = rawShapes[fixture.sh];
      const bodyIndex = ownerByFixture.get(fixtureIndex);
      if (!shape || bodyIndex === undefined) return;
      let mapShapeIndex = -1;
      if (this.map.nativeMap) {
        const matched = mapIndexByNative.get(fixtureIndex);
        if (matched !== undefined && !usedMapIndices.has(matched)) {
          mapShapeIndex = matched;
          usedMapIndices.add(matched);
        } else {
          mapShapeIndex = takeExtraMapIndex();
        }
      } else {
        mapShapeIndex = fixtureIndex;
      }
      const shapeId = this.map.shapes[mapShapeIndex]?.id;
      if (!shapeId) return;
      bindings.push({
        shapeId,
        mapShapeIndex,
        fixtureIndex,
        bodyIndex,
        shapeIndex: fixture.sh,
      });
    });
    return bindings;
  }

  createCapZones() {
    const authored = Array.isArray(this.rawNativeMap.capZones)
      ? this.rawNativeMap.capZones
      : [];
    if (authored.length === 0) return [];
    return createNativeClassicCapZones(authored, this.basePhysics);
  }

  getPlayer(id) {
    return this.players.get(String(id));
  }

  displayToNative(wx, wy) {
    return displayToNativeForMap(this.map, this.geometry, wx, wy, this.ppm);
  }

  nativeToDisplay(nx, ny) {
    return nativeToDisplayForMap(this.map, this.geometry, nx, ny, this.ppm);
  }

  setInput(id, payload) {
    const player = this.getPlayer(id);
    if (!player || !payload || typeof payload !== "object") return;
    const input = player.input;
    // A complete tap can arrive between two ticks. Sample each new press at
    // least once, including a single 5° adjustment while drawing an arrow.
    for (const key of Object.keys(input)) {
      const pressed = payload[key] === true;
      if (pressed && !input[key] && player.alive && this.phase === "playing") {
        player.pendingPresses.add(key);
      }
      input[key] = pressed;
    }
  }

  setAim(id, angleDegrees) {
    const player = this.getPlayer(id);
    const angle = Number(angleDegrees);
    if (!player || !Number.isFinite(angle)) return;
    let wrapped = angle % 360;
    if (wrapped < 0) wrapped += 360;
    if (!player.clientAim) {
      player.clientAim = true;
      player.aimBudget = AIM_BURST_SLACK_DEG;
      player.lastAimTime = this.time;
    } else {
      const dt = Math.max(0, this.time - (player.lastAimTime ?? this.time));
      player.aimBudget = Math.min(
        AIM_BURST_SLACK_DEG,
        (player.aimBudget ?? AIM_BURST_SLACK_DEG) + dt * AIM_MAX_DEG_PER_SEC
      );
      player.lastAimTime = this.time;
    }
    let diff = (wrapped - player.aimDegrees) % 360;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    const step = clamp(diff, -player.aimBudget, player.aimBudget);
    let next = (player.aimDegrees + step) % 360;
    if (next < 0) next += 360;
    player.aimDegrees = next;
    player.aimBudget -= Math.abs(step);
    const disc = this.discs && this.discs[player.numericId];
    if (disc) disc.da = next;
  }

  clearInput(id) {
    const player = this.getPlayer(id);
    if (!player) return;
    this.setInput(id, {});
    player.pendingPresses.clear();
  }

  removePlayer(id) {
    const player = this.getPlayer(id);
    if (!player) return;
    if (player.alive) {
      this.eliminate(player, "left", player.x, player.y);
    }
    if (this.discs) this.discs[player.numericId] = undefined;
    player.removed = true;
    this.players.delete(player.id);
    this.numericToId.delete(player.numericId);
    this.idToNumeric.delete(player.id);
  }

  drainEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }

  startRound({ countdown = false } = {}) {
    this.phase = countdown ? "countdown" : "playing";
    this.countdownTimer = countdown ? ROUND_COUNTDOWN : 0;
    this.winnerId = null;
    this.winnerTeam = null;
    this.roundTimeLeft = this.roundTime || Infinity;
    this.roundClock = 0;
    this.roundStartTick = this.tick;
    this.projectiles = [];
    this.events = [];
    this.shake = { x: 0, y: 0 };

    this.physics = cloneNativeMapPhysics(this.basePhysics);
    // Active-round native state: ftu === -1 enables simulation and shrink.
    this.physics.ftu = -1;
    this.setPlatformMotion(0, 0);
    this.capZones = this.createCapZones();

    const initialEnergy =
      this.nativeMode === "ar" ? 750 : this.nativeMode === "ard" ? 500 : 1000;
    this.discs = new Array(this.maxNumericId + 1);

    const roster = Array.from(this.players.values());
    if (!roster.length) return;
    this.roundTeams = new Set(
      roster.filter((player) => !player.removed).map((player) => player.team)
    );
    const { assignments, seed } = dealNativeSpawns({
      spawns: this.spawns,
      players: roster.map(({ numericId, team }) => ({ id: numericId, team })),
      seed: this.spawnSeed,
      teamsEnabled: this.teamsEnabled,
    });
    this.spawnSeed = seed;
    for (const spawn of assignments) {
      const player = this.players.get(this.numericToId.get(spawn.playerId));
      player.alive = !player.removed;
      player.removed = false;
      player.heavy = false;
      player.charge = 0;
      player.energy = initialEnergy;
      player.grapple = null;
      player.pendingPresses.clear();
      player.aimDegrees = 270;
      player.clientAim = false;
      player.aimBudget = AIM_BURST_SLACK_DEG;
      player.lastAimTime = this.time;
      const position = this.nativeToDisplay(spawn.x, spawn.y);
      player.x = position.x;
      player.y = position.y;
      player.vx = spawn.xv * this.displayScale;
      player.vy = spawn.yv * this.displayScale;

      this.discs[player.numericId] = {
        id: player.numericId,
        x: spawn.x,
        y: spawn.y,
        xv: spawn.xv,
        yv: spawn.yv,
        angle: 0,
        angularVelocity: 0,
        radius: PLAYER_RADIUS,
        energy: initialEnergy,
        heavy: false,
        alive: true,
        lhid: -1,
        lht: 0,
        sx: spawn.x,
        sy: spawn.y,
        sxv: spawn.xv,
        syv: spawn.yv,
        ni: false,
        ds: 0,
        da: player.aimDegrees,
        vt: 0,
      };
    }
  }

  eliminate(player, source, displayX, displayY) {
    if (!player || !player.alive) return;
    player.alive = false;
    player.grapple = null;
    player.charge = 0;
    if (this.discs) {
      const disc = this.discs[player.numericId];
      if (disc) {
        const pos = this.nativeToDisplay(disc.x, disc.y);
        player.x = pos.x;
        player.y = pos.y;
      }
    }
    if (Number.isFinite(displayX) && Number.isFinite(displayY)) {
      player.x = clamp(displayX, 0, this.map.width);
      player.y = clamp(displayY, 0, this.map.height);
    }
    this.events.push({
      type: "eliminated",
      playerId: player.id,
      name: player.name,
      source,
      x: round2(player.x),
      y: round2(player.y),
      color: player.color,
    });
  }

  killPlayer(playerOrId, source = "test") {
    const player =
      typeof playerOrId === "string"
        ? this.getPlayer(playerOrId)
        : playerOrId;
    if (!player) return;
    this.eliminate(player, source, player.x, player.y);
    if (this.discs) this.discs[player.numericId] = undefined;
  }

  buildInputBits() {
    const bitsByPlayer = {};
    for (const player of this.players.values()) {
      const playerAlive = player.alive && !player.removed;
      if (!playerAlive) continue;
      const disc = this.discs[player.numericId];
      if (!disc) continue;
      const { input, pendingPresses } = player;
      // When direction changes in the same tick, prefer the held direction.
      // Simultaneous held buttons still go to the native solver together.
      let bits = 0;
      if (input.left || (!input.right && pendingPresses.has("left"))) bits |= 1;
      if (input.right || (!input.left && pendingPresses.has("right"))) bits |= 2;
      if (input.up || (!input.down && pendingPresses.has("up"))) bits |= 4;
      if (input.down || (!input.up && pendingPresses.has("down"))) bits |= 8;
      if (input.heavy || pendingPresses.has("heavy")) bits |= 16;
      if (
        (input.special || pendingPresses.has("special")) &&
        (this.nativeMode === "sp" ||
          this.nativeMode === "ar" ||
          this.nativeMode === "ard")
      ) {
        bits |= 32;
      }
      pendingPresses.clear();
      bitsByPlayer[player.numericId] = bits;
    }
    return bitsByPlayer;
  }

  // Kinematic bodies need a velocity so contact impulses and grapples follow
  // the platform. Use consecutive poses to land on the editor path each tick.
  setPlatformMotion(time, nextTime) {
    let stepScale = 1;
    for (const binding of this.movingShapes) {
      const { mapShapeIndex, bodyIndex, shapeIndex } = binding;
      const shape = this.map.shapes[mapShapeIndex];
      if (shape.decorative) continue;
      const body = this.physics.bodies[bodyIndex];
      const current = getShapeTransform(shape, time);
      const next = getShapeTransform(shape, nextTime);
      const pos = this.displayToNative(current.x, current.y);
      body.p = [pos.x, pos.y];
      body.a = current.angle;
      const dx = (next.x - current.x) / this.displayScale;
      const dy = (next.y - current.y) / this.displayScale;
      // Otherwise Box2D clips fast slides, teleporting the fixture through
      // players at the start of the next tick. The game clock, controls and
      // recharge still advance once per 30 Hz tick.
      stepScale = Math.max(stepScale, Math.ceil(Math.hypot(dx, dy) / MAX_TRANSLATION));
      body.lv = [dx / NATIVE_DT, dy / NATIVE_DT];
      body.av = (next.angle - current.angle) / NATIVE_DT;
      if (!shape.sink?.shrink) continue;
      const source = this.basePhysics.shapes[shapeIndex];
      const target = this.physics.shapes[shapeIndex];
      // Unlike position, fixture dimensions don't advance inside Box2D.
      // Build them at the scale that will be shown in the resulting frame.
      if (source.type === "ci") target.r = source.r * next.scale;
      else if (source.type === "bx") {
        target.w = source.w * next.scale;
        target.h = source.h * next.scale;
      } else {
        target.v = source.v.map(([x, y]) => [x * next.scale, y * next.scale]);
      }
    }
    return stepScale;
  }

  snapshotShapeTransforms() {
    const shapes = Object.create(null);
    if (!this.physics) return shapes;
    const bodies = this.physics.bodies || [];
    const physicsShapes = this.physics.shapes || [];
    const shrinkByShape = new Map();
    for (const entry of this.physics.ss || []) {
      if (entry) shrinkByShape.set(entry[0], entry[1]);
    }
    for (const binding of this.dynamicShapeBindings) {
      const body = bodies[binding.bodyIndex];
      const shape = physicsShapes[binding.shapeIndex];
      if (!body || !shape) continue;
      const c = shape.c || [0, 0];
      const cos = Math.cos(body.a || 0);
      const sin = Math.sin(body.a || 0);
      const wx = body.p[0] + c[0] * cos - c[1] * sin;
      const wy = body.p[1] + c[0] * sin + c[1] * cos;
      const authored = this.map.shapes[binding.mapShapeIndex];
      // A no-physics fixture has no moving Box2D body. Animate its decoration
      // at the same instant as the solved bodies, including during pauses.
      const animated = authored.decorative && (authored.moving || authored.sink);
      const display = animated ? getShapeTransform(authored, this.roundClock) : this.nativeToDisplay(wx, wy);
      let scaleX = display.scale ?? (authored.sink?.shrink ? getShapeTransform(authored, this.roundClock).scale : 1);
      let scaleY = scaleX;
      if (shape.sk && shape.type !== "po") {
        const extent = shrinkByShape.get(binding.shapeIndex);
        if (extent !== undefined) {
          if (shape.type === "bx") {
            scaleX = shape.w > 0 ? extent / shape.w : 1;
          } else if (shape.type === "ci") {
            scaleX = scaleY = shape.r > 0 ? extent / shape.r : 1;
          }
        }
      }
      shapes[binding.shapeId] = {
        x: round2(display.x),
        y: round2(display.y),
        angle: round3(display.angle ?? ((body.a || 0) + (shape.a || 0))),
        scale: round3(scaleX),
        scaleX: round3(scaleX),
        scaleY: round3(scaleY),
      };
    }
    return shapes;
  }

  step(dt) {
    this.shake = { x: 0, y: 0 };
    if (this.phase === "countdown") {
      // Arena and players stay frozen at spawn during the 3s countdown,
      // while players may still toggle Heavy.
      for (const player of this.players.values()) {
        if (player.removed || !player.alive) continue;
        player.heavy = Boolean(player.input.heavy);
        const disc = this.discs && this.discs[player.numericId];
        if (disc) disc.heavy = player.heavy;
      }
      this.countdownTimer -= NATIVE_DT;
      if (this.countdownTimer <= 0) {
        this.countdownTimer = 0;
        this.phase = "playing";
      }
      return;
    }
    const inIntermission = this.phase === "intermission";
    if (inIntermission) {
      this.intermissionTimer -= NATIVE_DT;
      if (this.intermissionTimer <= 0) {
        if (this.matchOver) {
          this.phase = "ended";
          return;
        }
        this.round += 1;
        this.startRound({ countdown: true });
        return;
      }
      // Keep running simulation so remaining player(s) can still act while
      // the winner banner is shown.
    } else if (this.phase !== "playing") {
      return;
    }

    if (!inIntermission) {
      const outcome = this.getRoundOutcome();
      if (outcome) {
        this.endRound(outcome);
        return;
      }
    }

    this.tick += 1;
    this.time = this.tick * NATIVE_DT;
    const nextTime = (this.tick - this.roundStartTick) * NATIVE_DT;
    const stepScale = this.setPlatformMotion(this.roundClock, nextTime);
    this.roundClock = nextTime;
    if (this.roundTime) this.roundTimeLeft = this.roundTime - this.roundClock;

    const inputBits = this.buildInputBits();
    const frame = { capZones: this.capZones };
    if (this.nativeMode === "ar" || this.nativeMode === "ard") {
      frame.projectiles = this.projectiles;
    }

    const previousProjectiles = this.projectiles;
    this.physics.ftu = -1;
    const result = this.world.step(
      this.physics,
      this.discs,
      inputBits,
      {
        quality: this.nativeSettings.quality,
        stepScale,
        fly: this.nativeSettings.fly,
        noCollision: this.nativeSettings.noCollision,
        mode: this.nativeMode,
        respawn: false,
        radialBounds: true,
        teams: this.teams,
        teamCollision: this.teamsEnabled,
        balances: this.balances,
        knownPlayerIds: this.knownPlayerIds,
      },
      frame
    );
    this.physics = result.physics;
    this.physics.ftu = -1;
    this.capZones = Array.isArray(result.capZones) ? result.capZones : [];
    this.discs = result.discs;
    this.projectiles =
      this.nativeMode === "ar" || this.nativeMode === "ard"
        ? result.projectiles || []
        : [];
    // Native `shk` is applied directly in arena pixels, not scaled by ppm or
    // display scale. Snapshots carry every non-zero vector (including tiny
    // resting support impulses so the client restarts its shake tween), while
    // the event stream only reports visible impacts of at least one pixel.
    const shakeX = result.shake?.x || 0;
    const shakeY = result.shake?.y || 0;
    this.shake = { x: shakeX, y: shakeY };
    if (Math.hypot(shakeX, shakeY) >= 1) {
      this.events.push({
        type: "shake",
        x: round2(shakeX),
        y: round2(shakeY),
      });
    }

    // Native death records preserve the pre-elimination pose.
    const deathByNumericId = new Map();
    for (const death of result.deaths || []) {
      const id = this.numericToId.get(death.id);
      const player = id ? this.getPlayer(id) : null;
      if (!player) continue;
      const display = this.nativeToDisplay(death.x, death.y);
      deathByNumericId.set(death.id, { display, death });
      const source =
        death.cause === "arrow"
          ? "arrow"
          : death.cause === "out-of-world"
          ? "fall"
          : death.cause === "capture"
          ? "capture"
          : "hazard";
      this.eliminate(player, source, display.x, display.y);
    }

    for (const player of this.players.values()) {
      if (player.removed) continue;
      const disc = this.discs[player.numericId];
      if (disc) {
        const display = this.nativeToDisplay(disc.x, disc.y);
        player.x = display.x;
        player.y = display.y;
        player.vx = disc.xv * this.displayScale;
        player.vy = disc.yv * this.displayScale;
        player.alive = true;
        player.heavy = Boolean(disc.heavy);
        if (player.clientAim) {
          disc.da = player.aimDegrees;
        } else {
          player.aimDegrees = disc.da;
        }
        player.charge =
          this.nativeMode === "ar" || this.nativeMode === "ard"
            ? clamp(disc.ds / 100, 0, 1)
            : 0;
        player.energy = disc.energy;
        if (disc.swing) {
          const body = this.physics.bodies[disc.swing.b];
          if (body) {
            const px = disc.swing.p[0];
            const py = disc.swing.p[1];
            const cos = Math.cos(body.a || 0);
            const sin = Math.sin(body.a || 0);
            const anchor = this.nativeToDisplay(
              body.p[0] + px * cos - py * sin,
              body.p[1] + px * sin + py * cos
            );
            player.grapple = {
              x: anchor.x,
              y: anchor.y,
              ropeLen: disc.swing.l * this.displayScale,
            };
          } else {
            player.grapple = null;
          }
        } else {
          player.grapple = null;
        }
      } else if (!deathByNumericId.has(player.numericId)) {
        player.alive = false;
        player.grapple = null;
      }
    }

    // Emit arrow hit events for knockback/feedback.
    for (const contact of result.arrowContacts || []) {
      if (contact.disc === null) continue;
      const targetId = this.numericToId.get(contact.disc);
      if (!targetId) continue;
      const projectile = previousProjectiles[contact.projectile];
      const ownerId = projectile
        ? this.numericToId.get(projectile.did)
        : null;
      const target = this.getPlayer(targetId);
      this.events.push({
        type: "arrowHit",
        playerId: targetId,
        ownerId: ownerId || null,
        x: target ? round2(target.x) : null,
        y: target ? round2(target.y) : null,
        color: target ? target.color : null,
      });
    }

    if (!inIntermission && this.phase === "playing") {
      const outcome = this.getRoundOutcome();
      if (outcome) {
        this.endRound(outcome);
      } else if (this.roundTimeLeft <= 0) {
        this.endRound({});
      }
    }
  }

  getRoundOutcome() {
    const alive = Array.from(this.players.values()).filter(
      (player) => !player.removed && player.alive
    );
    if (this.teamsEnabled) {
      const aliveTeams = new Set(alive.map((player) => player.team));
      const startedTeams = this.roundTeams.size;
      if (aliveTeams.size === 0) return { draw: true };
      if (aliveTeams.size > 1) return null;
      if (startedTeams <= 1) return null;
      return { winnerTeam: Array.from(aliveTeams)[0] };
    }
    if (alive.length > 1) return null;
    return alive.length === 1 ? { winnerId: alive[0].id } : { draw: true };
  }

  endRound(outcome = {}) {
    if (this.phase !== "playing") return;
    const winnerId = !this.teamsEnabled ? outcome.winnerId || null : null;
    const winnerTeam = this.teamsEnabled ? outcome.winnerTeam || null : null;
    this.phase = "intermission";
    this.winnerId = winnerId;
    this.winnerTeam = winnerTeam;
    this.intermissionTimer = ROUND_INTERMISSION;
    // Keep live projectiles flying during the winner celebration.

    let winnerName = null;
    let score = null;
    if (winnerId) {
      const winner = this.getPlayer(winnerId);
      if (winner) {
        winner.roundWins += 1;
        if (winner.roundWins >= this.roundsToWin) {
          this.matchOver = true;
        }
        winnerName = winner.name;
        score = winner.roundWins;
      }
    } else if (winnerTeam) {
      this.teamScores[winnerTeam] = (this.teamScores[winnerTeam] || 0) + 1;
      if (this.teamScores[winnerTeam] >= this.roundsToWin) {
        this.matchOver = true;
      }
      winnerName = this.teamName(winnerTeam);
      score = this.teamScores[winnerTeam];
    }

    this.events.push({
      type: "roundEnd",
      round: this.round,
      winnerId,
      winnerTeam,
      winnerName,
      matchOver: this.matchOver,
      draw: !winnerId && !winnerTeam,
      score,
    });
  }

  teamName(team) {
    return `${TEAM_NAMES[team] || "Team"} team`;
  }

  getLeaderIds() {
    if (this.teamsEnabled) {
      const best = Math.max(0, ...this.teamIds.map((team) => this.teamScores[team] || 0));
      if (best <= 0) return [];
      const winners = new Set(
        this.teamIds.filter((team) => (this.teamScores[team] || 0) === best)
      );
      return Array.from(this.players.values())
        .filter((player) => winners.has(player.team))
        .map((player) => player.id);
    }
    let best = -1;
    const leaders = [];
    for (const player of this.players.values()) {
      if (player.roundWins > best) {
        best = player.roundWins;
        leaders.length = 0;
        leaders.push(player.id);
      } else if (player.roundWins === best) {
        leaders.push(player.id);
      }
    }
    return best > 0 ? leaders : [];
  }

  snapshotJoints() {
    const segments = [];
    const bodies = this.physics?.bodies || [];
    const joints = this.physics?.joints || [];
    const point = (body, x, y) => {
      const cos = Math.cos(body.a || 0);
      const sin = Math.sin(body.a || 0);
      return this.nativeToDisplay(
        body.p[0] + x * cos - y * sin,
        body.p[1] + x * sin + y * cos
      );
    };
    for (const joint of joints) {
      if (!joint || joint.d?.dl !== true) continue;
      if (joint.type === "rv" && joint.ba >= 0) {
        const body = bodies[joint.ba];
        if (!body) continue;
        const a = point(body, 0, 0);
        const b = point(body, joint.aa[0], joint.aa[1]);
        if (Math.hypot(b.x - a.x, b.y - a.y) < 0.25) continue;
        segments.push({
          x1: round2(a.x), y1: round2(a.y),
          x2: round2(b.x), y2: round2(b.y),
        });
      }
    }
    return segments;
  }

  snapshotCapZones() {
    if (!Array.isArray(this.capZones) || this.capZones.length === 0) return [];
    return this.capZones.map((zone) => ({
      i: zone.i,
      shapeId: this.shapeBindings.find((binding) => binding.fixtureIndex === zone.i)?.shapeId || null,
      ty: zone.ty,
      p: round2(zone.p),
      l: round2(zone.l),
      progress: zone.l > 0 ? round3(clamp(zone.p / zone.l, 0, 1)) : 0,
      o: zone.o,
      ot: zone.ot,
      ownerId: this.teamsEnabled
        ? null
        : zone.o >= 0
          ? this.numericToId.get(zone.o) || null
          : null,
      team: this.teamsEnabled && zone.o >= 2 && zone.o <= 5 ? zone.o : null,
    }));
  }

  snapshot() {
    let arrows = [];
    if (
      (this.nativeMode === "ar" || this.nativeMode === "ard") &&
      Array.isArray(this.projectiles)
    ) {
      arrows = [];
      for (let index = 0; index < this.projectiles.length; index++) {
        const arrow = this.projectiles[index];
        if (!arrow) continue;
        const display = this.nativeToDisplay(arrow.x, arrow.y);
        const speed = Math.hypot(arrow.xv, arrow.yv);
        const ownerId = this.numericToId.get(arrow.did);
        arrows.push({
          // A native projectile slot is reused after a hit. Include its birth
          // tick to prevent interpolation across unrelated shots.
          id: `${arrow.did}:${this.tick + arrow.fte}`,
          ownerId: ownerId || null,
          x: round2(display.x),
          y: round2(display.y),
          vx: round2(arrow.xv * this.displayScale),
          vy: round2(arrow.yv * this.displayScale),
          angle: round3(arrow.a),
          angularVelocity: round3(arrow.av),
          charge: round2(clamp((speed - 15) / 100, 0, 1)),
          death: this.nativeMode === "ard",
        });
      }
    }

    return {
      t: this.time,
      shake: { x: round3(this.shake.x), y: round3(this.shake.y) },
      mode: this.mode,
      phase: this.phase,
      round: this.round,
      roundsToWin: this.roundsToWin,
      matchOver: this.matchOver,
      roundTimeLeft:
        this.roundTime > 0 && this.phase === "playing"
          ? Math.max(0, Math.round(this.roundTimeLeft * 10) / 10)
          : null,
      intermissionTimeLeft:
        this.phase === "intermission"
          ? Math.max(0, Math.round(this.intermissionTimer * 10) / 10)
          : 0,
      countdownLeft:
        this.phase === "countdown"
          ? Math.max(1, Math.ceil(this.countdownTimer))
          : 0,
      winnerId: this.winnerId,
      winnerTeam: this.winnerTeam,
      teamsEnabled: this.teamsEnabled,
      teamScores: this.teamsEnabled
        ? this.teamIds.map((team) => ({
            team,
            name: TEAM_NAMES[team] || `Team ${team}`,
            color: TEAM_COLORS[team] || "#ffffff",
            score: this.teamScores[team] || 0,
          }))
        : [],
      shapes: this.snapshotShapeTransforms(),
      joints: this.snapshotJoints(),
      capZones: this.snapshotCapZones(),
      players: Array.from(this.players.values()).map((player) => ({
        id: player.id,
        name: player.name,
        color: player.color,
        team: player.team,
        x: round2(player.x),
        y: round2(player.y),
        vx: round2(player.vx),
        vy: round2(player.vy),
        r: round2(player.r),
        alive: player.alive,
        heavy: Boolean(player.heavy),
        charge: round2(player.charge || 0),
        grapple: player.grapple
          ? {
              x: round2(player.grapple.x),
              y: round2(player.grapple.y),
              ropeLen: round2(player.grapple.ropeLen),
            }
          : null,
        aimDegrees: player.aimDegrees,
        aim: {
          x: round3(Math.cos(player.aimDegrees * Math.PI / 180)),
          y: round3(Math.sin(player.aimDegrees * Math.PI / 180)),
        },
        special: player.charge > 0 || !!player.grapple,
        energy: player.energy,
        cooldown: this.nativeMode === "ar" || this.nativeMode === "ard"
          ? Math.ceil((1000 - player.energy) / ARROW_ENERGY_RECHARGE) / NATIVE_TPS
          : 0,
        roundWins: player.roundWins,
      })),
      arrows,
    };
  }

  dispose() {
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
  }
}

module.exports = {
  BounceWorld,
  PLAYER_RADIUS,
  PLAYER_COLORS,
  GRAVITY,
  MOVE_FORCE,
  FLY_FORCE,
  HEAVY_FORCE_MULTIPLIER,
  HEAVY_DENSITY_MULTIPLIER,
  HEAVY_MASS,
  BASE_PLAYER_MASS,
  ROUND_INTERMISSION,
  ROUND_COUNTDOWN,
  NATIVE_TPS,
  NATIVE_DT,
};
