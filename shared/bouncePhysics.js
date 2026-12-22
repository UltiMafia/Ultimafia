// Deterministic 2D physics for UltiMafia's Bounce game type.
//
// bonk.io's original physics is a modified Box2DWeb build
// (https://github.com/bonk-io/bonk1-box2d, based on Box2DFlash by Boris the
// Brave). Its maps are Box2D rigid bodies (rectangles, circles and polygons)
// with density, friction, restitution, joints and drag. This module implements
// a compact circle-vs-body physics simulation tuned to measured bonk.io
// constants (gravity, heavy mass/acceleration, speed cap, grip/slide and
// restitution) and adds the game rules: heavy mode, rotating platforms,
// arrows, death arrows, grapple and last-ball-standing rounds.
//
// The simulation is a pure function of state + inputs + fixed dt, so it can
// also be unit tested without sockets or a database.

const {
  normalizeMap,
  normalizeMode,
  getShapeTransform,
  getShapeVelocity,
} = require("./bounceMaps");

const PLAYER_RADIUS = 20;
const GRAVITY = 620;
const MOVE_ACCEL = 1800;
const MAX_SPEED = 820;
const HEAVY_MASS = 5;
const BASE_PLAYER_MASS = Math.PI * PLAYER_RADIUS * PLAYER_RADIUS;
const HEAVY_ACCEL_MULT = 1.0;
const SLIDE_SPEED = 500;
const GRIP = 150;
const GRIP_RUNNING = 30;
const FRICTION_SCALE = 0.2;
const PLAYER_RESTITUTION = 0.95;
const ARROW_RADIUS = 7;
const ARROW_MIN_SPEED = 900;
const ARROW_MAX_SPEED = 1550;
const ARROW_LIFETIME = 6;
const ARROW_CHARGE_TIME = 1.0;
const ARROW_MIN_CHARGE = 0.12;
const GRAPPLE_RANGE = 420;
const GRAPPLE_COOLDOWN = 0.45;
const ROUND_INTERMISSION = 2.4;
const MAX_SPEED_HARD_CAP = 1500;
const MAX_ANGULAR_SPEED = 24;
const KILL_MARGIN_SIDE = 160;
const KILL_MARGIN_BOTTOM = 80;
const KILL_TOP = -260;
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

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function worldToLocal(px, py, cx, cy, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dx = px - cx;
  const dy = py - cy;
  return [dx * c + dy * s, -dx * s + dy * c];
}

function localToWorld(lx, ly, cx, cy, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [cx + lx * c - ly * s, cy + lx * s + ly * c];
}

function localDirToWorld(nx, ny, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [nx * c - ny * s, nx * s + ny * c];
}

function pointInPolygon(x, y, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i][0];
    const yi = vertices[i][1];
    const xj = vertices[j][0];
    const yj = vertices[j][1];
    const intersects =
      (yi > y) !== (yj > y) &&
      x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lengthSq = abx * abx + aby * aby;
  let t = lengthSq > 0 ? ((px - ax) * abx + (py - ay) * aby) / lengthSq : 0;
  t = clamp(t, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return { x: cx, y: cy, dx, dy, dist: Math.hypot(dx, dy) };
}

function shapeArea(shape) {
  if (shape.type === "rect") return shape.width * shape.height;
  if (shape.type === "circle") return Math.PI * shape.radius * shape.radius;
  if (shape.type === "poly") {
    let sum = 0;
    const pts = shape.points;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      sum += x1 * y2 - x2 * y1;
    }
    return Math.abs(sum) / 2;
  }
  return 0;
}

function shapeInertiaAboutCenter(shape, mass) {
  if (shape.type === "rect") {
    return (mass * (shape.width * shape.width + shape.height * shape.height)) / 12;
  }
  if (shape.type === "circle") {
    return (mass * shape.radius * shape.radius) / 2;
  }
  if (shape.type === "poly") {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of shape.points) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    return (mass * ((maxX - minX) ** 2 + (maxY - minY) ** 2)) / 12;
  }
  return mass;
}

/**
 * Circle vs shape contact. tf has { x, y, angle, scale }.
 * Returns { nx, ny, pen } with normal pointing from shape to circle center.
 */
function circleShapeContact(cx, cy, radius, shape, tf) {
  const [lx, ly] = worldToLocal(cx, cy, tf.x, tf.y, tf.angle);
  const scale = tf.scale == null ? 1 : tf.scale;

  if (shape.type === "circle") {
    const dx = lx;
    const dy = ly;
    const dist = Math.hypot(dx, dy);
    const minDist = radius + shape.radius * scale;
    if (dist >= minDist) return null;
    let nx;
    let ny;
    if (dist > 1e-6) {
      nx = dx / dist;
      ny = dy / dist;
    } else {
      nx = 0;
      ny = -1;
    }
    const [wxn, wyn] = localDirToWorld(nx, ny, tf.angle);
    return { nx: wxn, ny: wyn, pen: minDist - dist };
  }

  if (shape.type === "rect") {
    const hx = (shape.width * scale) / 2;
    const hy = (shape.height * scale) / 2;
    const clx = clamp(lx, -hx, hx);
    const cly = clamp(ly, -hy, hy);
    const dx = lx - clx;
    const dy = ly - cly;
    const distSq = dx * dx + dy * dy;

    let nlx;
    let nly;
    let pen;

    if (distSq > 1e-10) {
      if (distSq > radius * radius) return null;
      const dist = Math.sqrt(distSq);
      nlx = dx / dist;
      nly = dy / dist;
      pen = radius - dist;
    } else {
      const toLeft = lx + hx;
      const toRight = hx - lx;
      const toTop = ly + hy;
      const toBottom = hy - ly;
      const min = Math.min(toLeft, toRight, toTop, toBottom);
      if (min === toLeft) {
        nlx = -1;
        nly = 0;
      } else if (min === toRight) {
        nlx = 1;
        nly = 0;
      } else if (min === toTop) {
        nlx = 0;
        nly = -1;
      } else {
        nlx = 0;
        nly = 1;
      }
      pen = radius + min;
    }
    const [wxn, wyn] = localDirToWorld(nlx, nly, tf.angle);
    return { nx: wxn, ny: wyn, pen };
  }

  if (shape.type === "poly") {
    const vertices = shape.points.map(([x, y]) => [x * scale, y * scale]);
    const inside = pointInPolygon(lx, ly, vertices);
    let best = null;
    let centroidX = 0;
    let centroidY = 0;
    for (const [vx, vy] of vertices) {
      centroidX += vx;
      centroidY += vy;
    }
    centroidX /= vertices.length;
    centroidY /= vertices.length;

    for (let i = 0; i < vertices.length; i++) {
      const [ax, ay] = vertices[i];
      const [bx, by] = vertices[(i + 1) % vertices.length];
      const closest = closestPointOnSegment(lx, ly, ax, ay, bx, by);
      if (!best || closest.dist < best.dist) {
        const ex = bx - ax;
        const ey = by - ay;
        const len = Math.hypot(ex, ey) || 1;
        let nxEdge = -ey / len;
        let nyEdge = ex / len;
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        if ((mx - centroidX) * nxEdge + (my - centroidY) * nyEdge < 0) {
          nxEdge = -nxEdge;
          nyEdge = -nyEdge;
        }
        best = { ...closest, nxEdge, nyEdge };
      }
    }

    let nlx;
    let nly;
    let pen;
    if (inside) {
      nlx = best.nxEdge;
      nly = best.nyEdge;
      pen = radius + best.dist;
    } else {
      if (best.dist > radius) return null;
      if (best.dist > 1e-6) {
        nlx = best.dx / best.dist;
        nly = best.dy / best.dist;
      } else {
        nlx = best.nxEdge;
        nly = best.nyEdge;
      }
      pen = radius - best.dist;
    }
    const [wxn, wyn] = localDirToWorld(nlx, nly, tf.angle);
    return { nx: wxn, ny: wyn, pen };
  }

  return null;
}

function closestSurfacePoint(cx, cy, shape, tf) {
  const [lx, ly] = worldToLocal(cx, cy, tf.x, tf.y, tf.angle);
  const scale = tf.scale == null ? 1 : tf.scale;

  if (shape.type === "circle") {
    const radius = shape.radius * scale;
    const dist = Math.hypot(lx, ly);
    if (dist < 1e-6) {
      const [wx, wy] = localToWorld(0, radius, tf.x, tf.y, tf.angle);
      return { x: wx, y: wy, dist: radius };
    }
    const ratio = radius / dist;
    const [wx, wy] = localToWorld(
      lx * ratio,
      ly * ratio,
      tf.x,
      tf.y,
      tf.angle
    );
    return { x: wx, y: wy, dist: Math.abs(dist - radius) };
  }

  if (shape.type === "rect") {
    const hx = (shape.width * scale) / 2;
    const hy = (shape.height * scale) / 2;
    const clx = clamp(lx, -hx, hx);
    const cly = clamp(ly, -hy, hy);
    let px = clx;
    let py = cly;
    if (lx === clx && ly === cly) {
      const options = [
        [-hx, cly],
        [hx, cly],
        [clx, -hy],
        [clx, hy],
      ];
      let best = null;
      for (const [ox, oy] of options) {
        const d = Math.hypot(ox - lx, oy - ly);
        if (!best || d < best.d) best = { x: ox, y: oy, d };
      }
      px = best.x;
      py = best.y;
    }
    const [wx, wy] = localToWorld(px, py, tf.x, tf.y, tf.angle);
    return { x: wx, y: wy, dist: Math.hypot(px - lx, py - ly) };
  }

  if (shape.type === "poly") {
    const vertices = shape.points.map(([x, y]) => [x * scale, y * scale]);
    let best = null;
    for (let i = 0; i < vertices.length; i++) {
      const [ax, ay] = vertices[i];
      const [bx, by] = vertices[(i + 1) % vertices.length];
      const closest = closestPointOnSegment(lx, ly, ax, ay, bx, by);
      if (!best || closest.dist < best.dist) best = closest;
    }
    const [wx, wy] = localToWorld(best.x, best.y, tf.x, tf.y, tf.angle);
    return { x: wx, y: wy, dist: best.dist };
  }

  return null;
}

class BounceWorld {
  constructor(options = {}) {
    this.map = normalizeMap(options.map);
    this.mode = normalizeMode(options.mode);
    this.roundsToWin = clamp(
      Math.floor(Number(options.roundsToWin) || 3),
      1,
      20
    );
    this.roundTime = Math.max(0, Number(options.roundTime) || 0);
    this.time = 0;
    this.roundClock = 0;
    this.round = 1;
    this.phase = "playing";
    this.winnerId = null;
    this.matchOver = false;
    this.intermissionTimer = 0;
    this.roundTimeLeft = this.roundTime || Infinity;
    this.events = [];
    this.arrows = [];
    this.nextArrowId = 1;
    this.players = new Map();
    this.bodies = new Map();

    // Group shape fixtures that share a dynamic body into a single rigid body.
    for (const shape of this.map.shapes) {
      if (!shape.bodyId) continue;
      let body = this.bodies.get(shape.bodyId);
      if (!body) {
        body = {
          id: shape.bodyId,
          pivot: { x: shape.pivot.x, y: shape.pivot.y },
          theta: 0,
          omega: shape.angularVelocity || 0,
          initialOmega: shape.angularVelocity || 0,
          angularDamping: shape.angularDamping || 0,
          angularStiffness: shape.angularStiffness || 0,
          gravityScale: shape.gravityScale == null ? 1 : shape.gravityScale,
          boundsX: shape.boundsX || null,
          shapes: [],
          mass: 0,
          inertia: 0,
        };
        this.bodies.set(shape.bodyId, body);
      }
      const density = shape.density == null ? 0.3 : shape.density;
      const mass = shapeArea(shape) * density;
      const rx = shape.x - body.pivot.x;
      const ry = shape.y - body.pivot.y;
      body.mass += mass;
      body.inertia +=
        shapeInertiaAboutCenter(shape, mass) + mass * (rx * rx + ry * ry);
      body.shapes.push(shape);
      // The body stores the first-defined initial velocity/damping.
      if (shape.pivot) body.pivot = { ...body.pivot };
    }
    for (const body of this.bodies.values()) {
      if (!body.inertia || !Number.isFinite(body.inertia)) {
        body.inertia = Math.max(1, body.mass * 100);
      }
    }

    const roster = Array.isArray(options.players) ? options.players : [];
    roster.forEach((entry, index) => {
      const id = String(entry.id);
      this.players.set(id, {
        id,
        name: String(entry.name || `Player ${index + 1}`),
        color: entry.color || PLAYER_COLORS[index % PLAYER_COLORS.length],
        r: PLAYER_RADIUS,
        x: this.map.width / 2,
        y: this.map.height / 3,
        vx: 0,
        vy: 0,
        alive: true,
        heavy: false,
        charge: 0,
        cooldown: 0,
        grounded: false,
        groundContact: null,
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
      });
    });

    this.startRound();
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
        input.aimX = aimX / len;
        input.aimY = aimY / len;
      }
    }
  }

  removePlayer(id) {
    const player = this.getPlayer(id);
    if (!player) return;
    if (player.alive) this.killPlayer(player, "left");
    player.removed = true;
    this.players.delete(player.id);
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
    const spawn = spawns[index % spawns.length];
    const layer = Math.floor(index / spawns.length);
    return {
      x: spawn.x + (layer ? (layer % 2 ? 26 : -26) : 0),
      y: spawn.y - layer * 22,
    };
  }

  startRound() {
    this.phase = "playing";
    this.winnerId = null;
    this.roundTimeLeft = this.roundTime || Infinity;
    this.roundClock = 0;
    this.arrows = [];
    this.events = [];

    for (const body of this.bodies.values()) {
      body.theta = 0;
      body.omega = body.initialOmega;
    }

    let index = 0;
    for (const player of this.players.values()) {
      const spawn = this.spawnFor(index);
      player.x = spawn.x;
      player.y = spawn.y;
      player.vx = 0;
      player.vy = 0;
      player.alive = !player.removed;
      player.heavy = false;
      player.charge = 0;
      player.cooldown = 0;
      player.grounded = false;
      player.groundContact = null;
      player.grapple = null;
      player.prevSpecial = false;
      player.input.special = false;
      index++;
    }
  }

  killPlayer(player, source = "fall") {
    if (!player || !player.alive) return;
    player.alive = false;
    player.vx = 0;
    player.vy = 0;
    player.grapple = null;
    player.charge = 0;
    player.prevSpecial = false;
    player.input.special = false;
    this.events.push({
      type: "eliminated",
      playerId: player.id,
      name: player.name,
      source,
    });
  }

  releaseGrapple(player, cooldown = GRAPPLE_COOLDOWN) {
    if (!player) return;
    player.grapple = null;
    player.cooldown = Math.max(player.cooldown || 0, cooldown);
  }

  dynamicTransform(shape, body = this.bodies.get(shape.bodyId)) {
    if (!body) return { x: shape.x, y: shape.y, angle: shape.angle || 0, scale: 1 };
    const c = Math.cos(body.theta);
    const s = Math.sin(body.theta);
    const rx = shape.x - body.pivot.x;
    const ry = shape.y - body.pivot.y;
    return {
      x: body.pivot.x + rx * c - ry * s,
      y: body.pivot.y + rx * s + ry * c,
      angle: (shape.angle || 0) + body.theta,
      scale: 1,
    };
  }

  shapeTransform(shape, time) {
    if (shape.bodyId) return this.dynamicTransform(shape);
    return getShapeTransform(shape, time);
  }

  // Velocity of the material point of a shape at world point (wx, wy).
  shapePointVelocity(shape, tf, wx, wy, time) {
    if (shape.bodyId) {
      const body = this.bodies.get(shape.bodyId);
      if (!body) return { x: 0, y: 0 };
      const rx = wx - body.pivot.x;
      const ry = wy - body.pivot.y;
      return { x: -body.omega * ry, y: body.omega * rx };
    }
    const lv = getShapeVelocity(shape, time);
    let vx = lv.x || 0;
    let vy = lv.y || 0;
    if (lv.angular) {
      const rx = wx - tf.x;
      const ry = wy - tf.y;
      vx += -lv.angular * ry;
      vy += lv.angular * rx;
    }
    return { x: vx, y: vy };
  }

  updateGrapple(player) {
    if (this.mode !== "Grapple") {
      player.grapple = null;
      return;
    }
    if (player.cooldown > 0) return;
    if (!player.input.special) {
      if (player.grapple) this.releaseGrapple(player, 0.12);
      return;
    }
    if (player.grapple) return;

    let best = null;
    for (const shape of this.map.shapes) {
      if (shape.death || shape.grapple === false) continue;
      const tf = this.shapeTransform(shape, this.roundClock);
      const point = closestSurfacePoint(player.x, player.y, shape, tf);
      if (!point) continue;
      const dist = Math.hypot(point.x - player.x, point.y - player.y);
      if (dist < 24 || dist > GRAPPLE_RANGE) continue;
      if (!best || dist < best.dist) best = { ...point, dist };
    }
    if (best) {
      player.grapple = {
        x: best.x,
        y: best.y,
        ropeLen: Math.max(56, best.dist),
      };
      this.events.push({ type: "grapple", playerId: player.id });
    }
  }

  fireArrow(player) {
    if (!player.alive) return;
    if (this.mode !== "Arrows" && this.mode !== "Death Arrows") return;
    if (player.charge < ARROW_MIN_CHARGE) return;
    const aimX = player.input.aimX || 1;
    const aimY = player.input.aimY || 0;
    const charge = clamp(player.charge, 0, 1);
    const speed = ARROW_MIN_SPEED + (ARROW_MAX_SPEED - ARROW_MIN_SPEED) * charge;
    const muzzle = player.r + ARROW_RADIUS + 2;
    this.arrows.push({
      id: this.nextArrowId++,
      ownerId: player.id,
      x: player.x + aimX * muzzle,
      y: player.y + aimY * muzzle,
      vx: aimX * speed + player.vx * 0.25,
      vy: aimY * speed + player.vy * 0.25,
      charge,
      age: 0,
      death: this.mode === "Death Arrows",
    });
    this.events.push({
      type: "arrowFired",
      playerId: player.id,
      name: player.name,
      charge,
      death: this.mode === "Death Arrows",
    });
  }

  integrateBodies(h) {
    for (const body of this.bodies.values()) {
      if (body.angularDamping) {
        body.omega *= Math.exp(-body.angularDamping * h);
      }
      if (body.gravityScale && this.map.gravity) {
        let torque = 0;
        for (const shape of body.shapes) {
          const tf = this.dynamicTransform(shape, body);
          const rx = tf.x - body.pivot.x;
          const density = shape.density == null ? 0.3 : shape.density;
          const mass = shapeArea(shape) * density;
          torque += rx * mass * this.map.gravity * body.gravityScale;
        }
        if (body.inertia > 0) body.omega += (torque / body.inertia) * h;
      }
      body.omega = clamp(body.omega, -MAX_ANGULAR_SPEED, MAX_ANGULAR_SPEED);
      const prevTheta = body.theta;
      body.theta += body.omega * h;
      if (body.boundsX) {
        const mainShape = body.shapes[0];
        const center = this.dynamicTransform(mainShape, body);
        if (center.x < body.boundsX[0] || center.x > body.boundsX[1]) {
          body.theta = prevTheta;
          body.omega = -body.omega;
        }
      }
      if (body.angularStiffness > 0) {
        const maxDelta = body.angularStiffness * h;
        if (Math.abs(body.omega) <= maxDelta) body.omega = 0;
        else body.omega -= Math.sign(body.omega) * maxDelta;
      }
    }
  }

  applyGroundGrip(player, h) {
    const contact = player.groundContact;
    if (!contact || !player.alive) return;
    const { shape, nx, ny, cx, cy } = contact;
    const tx = -ny;
    const ty = nx;
    const sv = this.shapePointVelocity(shape, contact.tf, cx, cy, this.roundClock);
    const vt = (player.vx - sv.x) * tx + (player.vy - sv.y) * ty;
    const runDir = (player.input.right ? 1 : 0) - (player.input.left ? 1 : 0);
    const gripMode =
      runDir * tx * vt > 0 || Math.abs(vt) > SLIDE_SPEED
        ? GRIP_RUNNING
        : GRIP;
    const friction = shape.friction == null ? 0.5 : shape.friction;
    const factor = 1 - Math.exp(-friction * FRICTION_SCALE * gripMode * h);
    const dv = vt * factor;
    player.vx -= dv * tx;
    player.vy -= dv * ty;

    if (shape.bodyId) {
      const body = this.bodies.get(shape.bodyId);
      if (body && body.inertia > 0) {
        const playerMass =
          BASE_PLAYER_MASS * (player.input.heavy ? HEAVY_MASS : 1);
        const jx = playerMass * dv * tx;
        const jy = playerMass * dv * ty;
        const rx = cx - body.pivot.x;
        const ry = cy - body.pivot.y;
        const torque = rx * jy - ry * jx;
        body.omega = clamp(
          body.omega + torque / body.inertia,
          -MAX_ANGULAR_SPEED,
          MAX_ANGULAR_SPEED
        );
      }
    }
  }

  resolveShapeCollision(player, shape, tf, subTime) {
    const contact = circleShapeContact(player.x, player.y, player.r, shape, tf);
    if (!contact) return;

    if (shape.death) {
      this.killPlayer(player, "hazard");
      return;
    }

    const { nx, ny, pen } = contact;
    player.x += nx * pen;
    player.y += ny * pen;

    // Contact point on the shape surface.
    const cx = player.x - nx * player.r;
    const cy = player.y - ny * player.r;
    const sv = this.shapePointVelocity(shape, tf, cx, cy, subTime);
    const rvx = player.vx - sv.x;
    const rvy = player.vy - sv.y;
    const vn = rvx * nx + rvy * ny;
    const playerMass =
      BASE_PLAYER_MASS * (player.input.heavy ? HEAVY_MASS : 1);
    const bounce = shape.bounce == null ? 0.8 : shape.bounce;
    // Box2D rests below a restitution threshold; without this a bouncy map
    // never lets balls settle or get ground grip.
    const e = Math.abs(vn) < 60 ? 0 : bounce;

    if (vn < 0) {
      if (shape.bodyId) {
        const body = this.bodies.get(shape.bodyId);
        const rx = cx - body.pivot.x;
        const ry = cy - body.pivot.y;
        const cross = rx * ny - ry * nx;
        const denom =
          1 / playerMass + (body.inertia > 0 ? (cross * cross) / body.inertia : 0);
        const j = (-(1 + e) * vn) / denom;
        player.vx += (j / playerMass) * nx;
        player.vy += (j / playerMass) * ny;
        if (body.inertia > 0) {
          body.omega = clamp(
            body.omega - (j * cross) / body.inertia,
            -MAX_ANGULAR_SPEED,
            MAX_ANGULAR_SPEED
          );
        }
      } else {
        const j = -(1 + e) * vn;
        player.vx += j * nx;
        player.vy += j * ny;
      }
    }

    if (ny < -0.35) {
      if (
        !player.groundContact ||
        (shape.friction || 0.5) >
          (player.groundContact.shape.friction || 0.5)
      ) {
        player.groundContact = { shape, tf, nx, ny, cx, cy };
      }
    }
  }

  step(dt) {
    const delta = clamp(Number(dt) || 1 / 60, 0.001, 0.1);

    if (this.phase === "intermission") {
      this.intermissionTimer -= delta;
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

    this.time += delta;
    this.roundClock += delta;

    if (this.roundTime && Number.isFinite(this.roundTimeLeft)) {
      this.roundTimeLeft -= delta;
      if (this.roundTimeLeft <= 0) {
        this.endRound(null);
        return;
      }
    }

    const substeps = 4;
    const h = delta / substeps;

    // Per-tick special handling (charge and release / grapple).
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      if (player.cooldown > 0)
        player.cooldown = Math.max(0, player.cooldown - delta);
      player.heavy = Boolean(player.input.heavy);
      if (this.mode === "Arrows" || this.mode === "Death Arrows") {
        if (player.input.special) {
          player.charge = Math.min(1, player.charge + delta / ARROW_CHARGE_TIME);
        } else if (player.prevSpecial) {
          this.fireArrow(player);
          player.charge = 0;
        } else {
          player.charge = 0;
        }
        player.prevSpecial = player.input.special;
      } else if (this.mode === "Grapple") {
        player.charge = 0;
        player.prevSpecial = player.input.special;
        this.updateGrapple(player);
      } else {
        player.charge = 0;
        player.prevSpecial = false;
      }
    }

    for (let substep = 0; substep < substeps; substep++) {
      const subTime = this.roundClock - delta + delta * ((substep + 1) / substeps);

      this.integrateBodies(h);

      // Integrate players.
      for (const player of this.players.values()) {
        if (!player.alive) continue;

        const input = player.input;
        let dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        let dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
        if (dx !== 0 && dy !== 0) {
          dx *= Math.SQRT1_2;
          dy *= Math.SQRT1_2;
        }

        const heavy = Boolean(input.heavy);
        const mass = heavy ? HEAVY_MASS : 1;
        const accel = (MOVE_ACCEL * (heavy ? HEAVY_ACCEL_MULT : 1)) / mass;

        if (dx !== 0) player.vx += dx * accel * h;
        if (dy !== 0) player.vy += dy * accel * h;
        if (this.map.gravity > 0) {
          player.vy += this.map.gravity * h;
        }

        player.vx = clamp(player.vx, -MAX_SPEED, MAX_SPEED);
        player.vy = clamp(player.vy, -MAX_SPEED, MAX_SPEED);
        const speed = Math.hypot(player.vx, player.vy);
        if (speed > MAX_SPEED_HARD_CAP) {
          const scale = MAX_SPEED_HARD_CAP / speed;
          player.vx *= scale;
          player.vy *= scale;
        }

        player.x += player.vx * h;
        player.y += player.vy * h;

        // Rope constraint.
        if (player.grapple) {
          const gx = player.x - player.grapple.x;
          const gy = player.y - player.grapple.y;
          const dist = Math.hypot(gx, gy);
          const ropeLen = player.grapple.ropeLen;
          if (dist > ropeLen && dist > 1e-6) {
            const nx = gx / dist;
            const ny = gy / dist;
            const excess = dist - ropeLen;
            player.x -= nx * excess;
            player.y -= ny * excess;
            const outward = player.vx * nx + player.vy * ny;
            if (outward > 0) {
              player.vx -= nx * outward;
              player.vy -= ny * outward;
            }
          }
        }

        player.grounded = false;
        player.groundContact = null;

        for (const shape of this.map.shapes) {
          if (!player.alive) break;
          const tf = this.shapeTransform(shape, subTime);
          this.resolveShapeCollision(player, shape, tf, subTime);
        }

        if (player.groundContact) player.grounded = true;

        if (
          player.alive &&
          (player.x < -KILL_MARGIN_SIDE ||
            player.x > this.map.width + KILL_MARGIN_SIDE ||
            player.y > this.map.height + KILL_MARGIN_BOTTOM ||
            player.y < KILL_TOP)
        ) {
          this.killPlayer(player, "fall");
        }
      }

      // Player vs player collisions.
      const list = Array.from(this.players.values()).filter((p) => p.alive);
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          if (!a.alive || !b.alive) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          const minDist = a.r + b.r;
          if (dist >= minDist) continue;

          let nx;
          let ny;
          if (dist > 1e-6) {
            nx = dx / dist;
            ny = dy / dist;
          } else {
            nx = 1;
            ny = 0;
          }
          const pen = minDist - dist;
          const massA =
            BASE_PLAYER_MASS * (a.input.heavy ? HEAVY_MASS : 1);
          const massB =
            BASE_PLAYER_MASS * (b.input.heavy ? HEAVY_MASS : 1);
          const invA = 1 / massA;
          const invB = 1 / massB;
          const totalInv = invA + invB;

          a.x -= nx * pen * (invA / totalInv);
          a.y -= ny * pen * (invA / totalInv);
          b.x += nx * pen * (invB / totalInv);
          b.y += ny * pen * (invB / totalInv);

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const impulse = (-(1 + PLAYER_RESTITUTION) * vn) / totalInv;
            a.vx -= impulse * nx * invA;
            a.vy -= impulse * ny * invA;
            b.vx += impulse * nx * invB;
            b.vy += impulse * ny * invB;
          }

          if (this.mode === "Grapple" && (a.grapple || b.grapple)) {
            this.releaseGrapple(a);
            this.releaseGrapple(b);
          }
        }
      }

      // Grip against the surface each player is standing on.
      for (const player of this.players.values()) {
        if (player.alive) this.applyGroundGrip(player, h);
      }

      // Arrows.
      for (let i = this.arrows.length - 1; i >= 0; i--) {
        const arrow = this.arrows[i];
        arrow.age += h;
        if (arrow.age > ARROW_LIFETIME) {
          this.arrows.splice(i, 1);
          continue;
        }
        if (this.map.gravity > 0) {
          arrow.vy += this.map.gravity * 0.08 * h;
        }
        arrow.x += arrow.vx * h;
        arrow.y += arrow.vy * h;

        if (
          arrow.x < -200 ||
          arrow.x > this.map.width + 200 ||
          arrow.y > this.map.height + 200 ||
          arrow.y < -400
        ) {
          this.arrows.splice(i, 1);
          continue;
        }

        let hitShape = false;
        for (const shape of this.map.shapes) {
          const tf = this.shapeTransform(shape, subTime);
          const contact = circleShapeContact(
            arrow.x,
            arrow.y,
            ARROW_RADIUS,
            shape,
            tf
          );
          if (contact) {
            hitShape = true;
            break;
          }
        }
        if (hitShape) {
          this.arrows.splice(i, 1);
          continue;
        }

        let hitPlayer = null;
        for (const player of this.players.values()) {
          if (!player.alive) continue;
          if (player.id === arrow.ownerId && arrow.age < 0.25) continue;
          const dist = Math.hypot(player.x - arrow.x, player.y - arrow.y);
          if (dist <= player.r + ARROW_RADIUS) {
            hitPlayer = player;
            break;
          }
        }
        if (hitPlayer) {
          if (arrow.death) {
            this.killPlayer(hitPlayer, "arrow");
          } else {
            const speed = Math.hypot(arrow.vx, arrow.vy) || 1;
            const nx = arrow.vx / speed;
            const ny = arrow.vy / speed;
            const massFactor = hitPlayer.input.heavy ? HEAVY_MASS : 1;
            const knock =
              (460 + 900 * arrow.charge) / Math.sqrt(massFactor);
            hitPlayer.vx += nx * knock;
            hitPlayer.vy += ny * knock - 90;
            this.events.push({
              type: "arrowHit",
              playerId: hitPlayer.id,
              ownerId: arrow.ownerId,
            });
          }
          this.arrows.splice(i, 1);
        }
      }
    }

    const alive = Array.from(this.players.values()).filter((p) => p.alive);
    if (alive.length <= 1) {
      this.endRound(alive.length === 1 ? alive[0].id : null);
    }
  }

  endRound(winnerId) {
    if (this.phase !== "playing") return;
    this.phase = "intermission";
    this.winnerId = winnerId || null;
    this.intermissionTimer = ROUND_INTERMISSION;
    this.arrows = [];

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
      winnerName: this.winnerId ? this.getPlayer(this.winnerId)?.name : null,
      matchOver: this.matchOver,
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
    const shapes = {};
    for (const shape of this.map.shapes) {
      if (shape.bodyId || shape.moving || shape.sink) {
        const tf = this.shapeTransform(shape, this.roundClock);
        shapes[shape.id] = {
          x: Math.round(tf.x * 100) / 100,
          y: Math.round(tf.y * 100) / 100,
          angle: Math.round(tf.angle * 1000) / 1000,
          scale: Math.round((tf.scale == null ? 1 : tf.scale) * 1000) / 1000,
        };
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
      shapes,
      players: Array.from(this.players.values()).map((player) => ({
        id: player.id,
        name: player.name,
        color: player.color,
        x: Math.round(player.x * 100) / 100,
        y: Math.round(player.y * 100) / 100,
        vx: Math.round(player.vx * 100) / 100,
        vy: Math.round(player.vy * 100) / 100,
        r: player.r,
        alive: player.alive,
        heavy: Boolean(player.input.heavy),
        charge: Math.round(player.charge * 100) / 100,
        grapple: player.grapple
          ? {
              x: Math.round(player.grapple.x * 100) / 100,
              y: Math.round(player.grapple.y * 100) / 100,
              ropeLen: Math.round(player.grapple.ropeLen * 100) / 100,
            }
          : null,
        aim: { x: player.input.aimX, y: player.input.aimY },
        special: Boolean(player.input.special),
        cooldown: Math.round((player.cooldown || 0) * 100) / 100,
        roundWins: player.roundWins,
      })),
      arrows: this.arrows.map((arrow) => ({
        id: arrow.id,
        ownerId: arrow.ownerId,
        x: Math.round(arrow.x * 100) / 100,
        y: Math.round(arrow.y * 100) / 100,
        vx: Math.round(arrow.vx * 100) / 100,
        vy: Math.round(arrow.vy * 100) / 100,
        charge: Math.round(arrow.charge * 100) / 100,
        death: arrow.death,
      })),
    };
  }
}

module.exports = {
  BounceWorld,
  PLAYER_RADIUS,
  GRAVITY,
  MOVE_ACCEL,
  MAX_SPEED,
  HEAVY_MASS,
  BASE_PLAYER_MASS,
  HEAVY_ACCEL_MULT,
  SLIDE_SPEED,
  GRIP,
  GRIP_RUNNING,
  GRAPPLE_RANGE,
  ROUND_INTERMISSION,
  ARROW_RADIUS,
  PLAYER_COLORS,
  circleShapeContact,
  closestSurfacePoint,
  worldToLocal,
  localToWorld,
};
