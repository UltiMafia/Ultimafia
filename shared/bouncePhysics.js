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
  DISPLAY_CX,
  DISPLAY_CY,
} = require("./bounceMaps");
const {
  createNativeClassicWorld,
  createNativeClassicCapZones,
} = require("./bonk_native/core/native-classic-world");
const {
  normalizeNativeMap,
  cloneNativeMapPhysics,
} = require("./bonk_native/core/native-map-state");

const NATIVE_TPS = 30;
const NATIVE_DT = 1 / NATIVE_TPS;
const GRAVITY = 20;
const MOVE_FORCE = 12;
const FLY_FORCE = 20;
const HEAVY_FORCE_MULTIPLIER = 0.7;
const HEAVY_DENSITY_MULTIPLIER = 3.7;
const PLAYER_RADIUS = 1;
const HEAVY_MASS = 1 + HEAVY_DENSITY_MULTIPLIER;
const BASE_PLAYER_MASS = 1;
const ROUND_INTERMISSION = 2.4;
const PLAYER_COLORS = [
  "#4dabf7",
  "#ff6b6b",
  "#51cf66",
  "#ffd43b",
  "#cc5de8",
  "#ff922b",
  "#20c997",
  "#f783ac",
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

function displayToNative(wx, wy, ppm) {
  const rawX = (wx - DISPLAY_CX) / DISPLAY_SCALE;
  const rawY = (wy - DISPLAY_CY) / DISPLAY_SCALE;
  return {
    x: (rawX + 365) / ppm,
    y: (rawY + 250) / ppm,
  };
}

function nativeToDisplay(nx, ny, ppm) {
  const rawX = nx * ppm - 365;
  const rawY = ny * ppm - 250;
  return {
    x: DISPLAY_CX + rawX * DISPLAY_SCALE,
    y: DISPLAY_CY + rawY * DISPLAY_SCALE,
  };
}

function normalizePpm(rawPhysics) {
  const number = Number(rawPhysics && rawPhysics.ppm);
  return Number.isFinite(number) && number >= 2 && number <= 300 ? number : 15;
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
    this.roundTimeLeft = this.roundTime || Infinity;
    this.events = [];
    this.projectiles = [];
    this.players = new Map();
    this.numericToId = new Map();
    this.idToNumeric = new Map();
    this.world = createNativeClassicWorld();

    this.rawNativeMap = toNativeMap(this.map);
    this.basePhysics = normalizeNativeMap(this.rawNativeMap, {
      authored: true,
    });
    this.ppm = this.basePhysics.ppm;
    this.displayScale = this.ppm * DISPLAY_SCALE;
    this.nativeSettings = {
      respawn: Boolean(this.rawNativeMap.s && this.rawNativeMap.s.re),
      noCollision: Boolean(this.rawNativeMap.s && this.rawNativeMap.s.nc),
      fly: Boolean(this.rawNativeMap.s && this.rawNativeMap.s.fl),
      quality: this.rawNativeMap.s && this.rawNativeMap.s.pq === 2 ? 2 : 1,
    };
    this.shapeBindings = this.buildShapeBindings();
    this.capZones = this.createCapZones();

    const roster = Array.isArray(options.players) ? options.players : [];
    roster.forEach((entry, index) => {
      const id = String(entry.id);
      const numericId = index;
      const player = {
        id,
        numericId,
        name: String(entry.name || `Player ${index + 1}`),
        color: entry.color || PLAYER_COLORS[index % PLAYER_COLORS.length],
        r: this.displayScale,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        alive: true,
        removed: false,
        heavy: false,
        charge: 0,
        cooldown: 0,
        energy: 1000,
        grounded: false,
        grapple: null,
        roundWins: 0,
        prevSpecial: false,
        input: {
          up: false,
          down: false,
          left: false,
          right: false,
          heavy: false,
          special: false,
          aimX: 1,
          aimY: 0,
        },
        aimDirty: false,
        lastAimAngle: 0,
      };
      this.players.set(id, player);
      this.numericToId.set(numericId, id);
      this.idToNumeric.set(id, numericId);
    });

    this.maxNumericId = roster.length - 1;
    this.teams = new Array(roster.length).fill(1);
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
      for (const fixtureIndex of body.fx || []) {
        ownerByFixture.set(fixtureIndex, bodyIndex);
      }
    });
    const bindings = [];
    rawFixtures.forEach((fixture, fixtureIndex) => {
      if (!fixture) return;
      const shape = rawShapes[fixture.sh];
      const bodyIndex = ownerByFixture.get(fixtureIndex);
      if (!shape || bodyIndex === undefined) return;
      let shapeId;
      if (this.map.nativeMap) {
        shapeId = `f${fixtureIndex}`;
      } else {
        shapeId = (this.map.shapes[fixtureIndex] || this.map.shapes[bindings.length] || {}).id;
      }
      if (!shapeId) return;
      bindings.push({
        shapeId,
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

  setInput(id, payload) {
    const player = this.getPlayer(id);
    if (!player || !payload || typeof payload !== "object") return;
    const input = player.input;
    input.up = Boolean(payload.up);
    input.down = Boolean(payload.down);
    input.left = Boolean(payload.left);
    input.right = Boolean(payload.right);
    input.heavy = Boolean(payload.heavy);
    input.special = Boolean(payload.special);
    const aimX = Number(payload.aimX);
    const aimY = Number(payload.aimY);
    if (Number.isFinite(aimX) && Number.isFinite(aimY)) {
      const len = Math.hypot(aimX, aimY);
      if (len > 1e-4) {
        const nx = aimX / len;
        const ny = aimY / len;
        if (
          Math.abs(nx - input.aimX) > 0.0001 ||
          Math.abs(ny - input.aimY) > 0.0001
        ) {
          input.aimX = nx;
          input.aimY = ny;
          player.aimDirty = true;
        }
      }
    }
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

  spawnFor(index) {
    const spawns = this.map.spawns.length
      ? this.map.spawns
      : [{ x: this.map.width / 2, y: this.map.height / 3 }];
    return spawns[index % spawns.length];
  }

  startRound() {
    this.phase = "playing";
    this.winnerId = null;
    this.roundTimeLeft = this.roundTime || Infinity;
    this.roundClock = 0;
    this.projectiles = [];
    this.events = [];

    this.physics = cloneNativeMapPhysics(this.basePhysics);
    // Active-round native state: ftu === -1 enables simulation and shrink.
    this.physics.ftu = -1;
    this.capZones = this.createCapZones();

    const initialEnergy =
      this.nativeMode === "ar" ? 750 : this.nativeMode === "ard" ? 500 : 1000;
    this.discs = new Array(this.maxNumericId + 1);

    let spawnIndex = 0;
    for (const player of this.players.values()) {
      player.alive = !player.removed;
      player.removed = false;
      player.heavy = false;
      player.charge = 0;
      player.cooldown = 0;
      player.energy = initialEnergy;
      player.grounded = false;
      player.grapple = null;
      player.prevSpecial = false;
      player.input.special = false;

      const spawn = this.spawnFor(spawnIndex++);
      const nativePos = displayToNative(spawn.x, spawn.y, this.ppm);
      player.x = spawn.x;
      player.y = spawn.y;
      player.vx = 0;
      player.vy = 0;

      const aimDegrees =
        ((Math.atan2(player.input.aimY, player.input.aimX) * 180) / Math.PI +
          360) %
        360;
      player.aimDirty = false;
      player.lastAimAngle = aimDegrees;

      this.discs[player.numericId] = {
        id: player.numericId,
        x: nativePos.x,
        y: nativePos.y,
        xv: 0,
        yv: 0,
        angle: 0,
        angularVelocity: 0,
        radius: PLAYER_RADIUS,
        energy: initialEnergy,
        heavy: false,
        alive: true,
        lhid: -1,
        lht: 0,
        sx: nativePos.x,
        sy: nativePos.y,
        sxv: 0,
        syv: 0,
        ni: false,
        ds: 0,
        da: aimDegrees,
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
        const pos = nativeToDisplay(disc.x, disc.y, this.ppm);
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
      const input = player.input;
      let bits = 0;
      if (input.left) bits |= 1;
      if (input.right) bits |= 2;
      if (input.up) bits |= 4;
      if (input.down) bits |= 8;
      if (input.heavy) bits |= 16;
      if (
        input.special &&
        (this.nativeMode === "sp" ||
          this.nativeMode === "ar" ||
          this.nativeMode === "ard")
      ) {
        bits |= 32;
      }
      if (
        (this.nativeMode === "ar" || this.nativeMode === "ard") &&
        player.aimDirty
      ) {
        const degrees =
          ((Math.atan2(input.aimY, input.aimX) * 180) / Math.PI + 360) % 360;
        disc.da = degrees;
        player.lastAimAngle = degrees;
        player.aimDirty = false;
      }
      bitsByPlayer[player.numericId] = bits;
    }
    return bitsByPlayer;
  }

  snapshotShapeTransforms() {
    const shapes = {};
    if (!this.physics) return shapes;
    const bodies = this.physics.bodies || [];
    const physicsShapes = this.physics.shapes || [];
    const shrinkByShape = new Map();
    for (const entry of this.physics.ss || []) {
      if (entry) shrinkByShape.set(entry[0], entry[1]);
    }
    for (const binding of this.shapeBindings) {
      const body = bodies[binding.bodyIndex];
      const shape = physicsShapes[binding.shapeIndex];
      if (!body || !shape) continue;
      const c = shape.c || [0, 0];
      const cos = Math.cos(body.a || 0);
      const sin = Math.sin(body.a || 0);
      const wx = body.p[0] + c[0] * cos - c[1] * sin;
      const wy = body.p[1] + c[0] * sin + c[1] * cos;
      const display = nativeToDisplay(wx, wy, this.ppm);
      let scaleX = 1;
      let scaleY = 1;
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
        angle: round3((body.a || 0) + (shape.a || 0)),
        scale: round3(scaleX),
        scaleX: round3(scaleX),
        scaleY: round3(scaleY),
      };
    }
    return shapes;
  }

  step(dt) {
    if (this.phase === "intermission") {
      this.intermissionTimer -= NATIVE_DT;
      if (this.intermissionTimer <= 0) {
        if (this.matchOver) {
          this.phase = "ended";
        } else {
          this.round += 1;
          this.startRound();
        }
      }
      return;
    }
    if (this.phase !== "playing") return;

    this.tick += 1;
    this.time = this.tick * NATIVE_DT;
    this.roundClock += NATIVE_DT;

    if (this.roundTime && Number.isFinite(this.roundTimeLeft)) {
      this.roundTimeLeft -= NATIVE_DT;
      if (this.roundTimeLeft <= 0) {
        this.endRound(null);
        return;
      }
    }

    const alivePlayers = Array.from(this.players.values()).filter(
      (player) => !player.removed && player.alive
    );
    if (alivePlayers.length <= 1) {
      this.endRound(alivePlayers.length === 1 ? alivePlayers[0].id : null);
      return;
    }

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
        fly: this.nativeSettings.fly,
        noCollision: this.nativeSettings.noCollision,
        mode: this.nativeMode,
        respawn: false,
        radialBounds: true,
        teams: this.teams,
        teamCollision: false,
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

    // Native death records preserve the pre-elimination pose.
    const deathByNumericId = new Map();
    for (const death of result.deaths || []) {
      const id = this.numericToId.get(death.id);
      const player = id ? this.getPlayer(id) : null;
      if (!player) continue;
      const display = nativeToDisplay(death.x, death.y, this.ppm);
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
        const display = nativeToDisplay(disc.x, disc.y, this.ppm);
        player.x = display.x;
        player.y = display.y;
        player.vx = disc.xv * this.displayScale;
        player.vy = disc.yv * this.displayScale;
        player.alive = true;
        player.heavy = Boolean(disc.heavy);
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
            const anchor = nativeToDisplay(
              body.p[0] + px * cos - py * sin,
              body.p[1] + px * sin + py * cos,
              this.ppm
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
      this.events.push({
        type: "arrowHit",
        playerId: targetId,
        ownerId: ownerId || null,
      });
    }

    const alive = Array.from(this.players.values()).filter(
      (player) => !player.removed && player.alive
    );
    if (this.phase === "playing" && alive.length <= 1) {
      this.endRound(alive.length === 1 ? alive[0].id : null);
    }
  }

  endRound(winnerId) {
    if (this.phase !== "playing") return;
    this.phase = "intermission";
    this.winnerId = winnerId || null;
    this.intermissionTimer = ROUND_INTERMISSION;
    this.projectiles = [];

    if (this.winnerId) {
      const winner = this.getPlayer(this.winnerId);
      if (winner) {
        winner.roundWins += 1;
        if (winner.roundWins >= this.roundsToWin) {
          this.matchOver = true;
        }
      }
    }

    this.events.push({
      type: "roundEnd",
      round: this.round,
      winnerId: this.winnerId,
      winnerName: this.winnerId
        ? this.getPlayer(this.winnerId)?.name || null
        : null,
      matchOver: this.matchOver,
      draw: !this.winnerId,
      score: this.winnerId
        ? this.getPlayer(this.winnerId)?.roundWins ?? null
        : null,
    });
  }

  getLeaderIds() {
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
        const display = nativeToDisplay(arrow.x, arrow.y, this.ppm);
        const speed = Math.hypot(arrow.xv, arrow.yv);
        const ownerId = this.numericToId.get(arrow.did);
        arrows.push({
          id: index + 1,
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
      winnerId: this.winnerId,
      shapes: this.snapshotShapeTransforms(),
      players: Array.from(this.players.values()).map((player) => ({
        id: player.id,
        name: player.name,
        color: player.color,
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
        aim: { x: player.input.aimX, y: player.input.aimY },
        special: Boolean(player.input.special),
        cooldown: 0,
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
  NATIVE_TPS,
  NATIVE_DT,
};
