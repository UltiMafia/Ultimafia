// Bounce maps: schema, validation, codec and the bundled default maps.
//
// Bounce is UltiMafia's recreation of bonk.io. The bundled layouts are
// reconstructed from the classic bonk.io maps and their original Flash map
// data; original creators are credited on each map and in the game UI.
//
// Map format references:
// - https://github.com/UnmatchedBracket/DemystifyBonk (MAPFORMAT.md)
// - https://github.com/PixelMelt/bonk-map
// - https://github.com/Varuu-0/bonk-rl-env (legacy Flash map structure)
//
// This module is dependency-free so both the Node game server and the React
// client can import it.

const { NATIVE_MAPS } = require("./bounceNativeMaps");

const MAP_FORMAT = "bounce-map";
const MAP_VERSION = 1;
const MAP_CODE_PREFIX = "BNC1:";

const BOUNCE_MODES = ["Classic", "Arrows", "Death Arrows", "Grapple"];

const BOUNCE_MODE_INFO = {
  Classic: {
    id: "Classic",
    label: "Classic",
    description: "Last ball standing. Move with the arrow keys / WASD and hold X or Space to go heavy.",
  },
  Arrows: {
    id: "Arrows",
    label: "Arrows",
    description: "Hold Z or left-click to charge an arrow, aim with the mouse, release to fire. Arrows knock opponents back.",
  },
  "Death Arrows": {
    id: "Death Arrows",
    label: "Death Arrows",
    description: "Hold Z or left-click to charge an arrow, aim with the mouse, release to fire. Any arrow hit is instant elimination.",
  },
  Grapple: {
    id: "Grapple",
    label: "Grapple",
    description: "Hold Z or left-click to latch a grapple onto the nearest surface and swing. Enemy contact knocks you off.",
  },
};

function normalizeMode(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ");
  for (const mode of BOUNCE_MODES) {
    if (mode.toLowerCase() === raw) return mode;
  }
  if (raw === "deatharrows" || raw === "death arrows") return "Death Arrows";
  if (raw === "classic") return "Classic";
  if (raw === "arrows") return "Arrows";
  if (raw === "grapple") return "Grapple";
  return "Classic";
}

function finite(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function cleanText(value, fallback, maxLength = 40) {
  const text = String(value == null ? "" : value)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  if (!text) return fallback;
  return text.slice(0, maxLength);
}

function cleanColor(value, fallback = "#5c7cfa") {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || ""))
    ? String(value).toLowerCase()
    : fallback;
}

function normalizePoint(point, fallback) {
  if (Array.isArray(point)) {
    return [finite(point[0], fallback[0]), finite(point[1], fallback[1])];
  }
  if (point && typeof point === "object") {
    return [finite(point.x, fallback[0]), finite(point.y, fallback[1])];
  }
  return [...fallback];
}

function sanitizeMoving(moving) {
  if (!moving || typeof moving !== "object") return undefined;
  const axis = ["x", "y", "rotate"].includes(moving.axis) ? moving.axis : "x";
  return {
    axis,
    amplitude:
      axis === "rotate"
        ? clamp(finite(moving.amplitude, 0.8), 0.05, Math.PI)
        : clamp(finite(moving.amplitude, 80), 4, 600),
    period: clamp(finite(moving.period, 6), 0.5, 60),
    phase: finite(moving.phase, 0),
  };
}

function sanitizeShape(raw, index) {
  if (!raw || typeof raw !== "object") return null;
  const type = raw.type;
  if (!["rect", "circle", "poly"].includes(type)) return null;

  const shape = {
    id: cleanText(raw.id, `s${index + 1}`, 32),
    type,
    x: finite(raw.x, 0),
    y: finite(raw.y, 0),
    angle: finite(raw.angle, 0),
    bounce: clamp(finite(raw.bounce, 0.8), 0, 1),
    friction: clamp(finite(raw.friction, 0.5), 0, 1),
    death: Boolean(raw.death),
    grapple: raw.grapple !== false,
    color: cleanColor(raw.color, type === "circle" ? "#f08c00" : "#8bc34a"),
  };

  if (type === "rect") {
    shape.width = clamp(finite(raw.width, 200), 4, 4000);
    shape.height = clamp(finite(raw.height, 28), 4, 4000);
  } else if (type === "circle") {
    shape.radius = clamp(finite(raw.radius, 60), 4, 2000);
  } else if (type === "poly") {
    const vertices = Array.isArray(raw.points) ? raw.points.slice(0, 16) : [];
    if (vertices.length < 3) return null;
    shape.points = vertices.map((point, pointIndex) =>
      normalizePoint(point, [pointIndex, 0])
    );
  }

  const moving = sanitizeMoving(raw.moving);
  if (moving) shape.moving = moving;

  if (raw.sink && typeof raw.sink === "object") {
    shape.sink = {
      speed: clamp(finite(raw.sink.speed, 40), -400, 500),
      shrink: clamp(finite(raw.sink.shrink, 0), 0, 0.5),
    };
  }

  if (raw.bodyId || raw.dynamic) {
    shape.bodyId = cleanText(raw.bodyId || raw.id, shape.id, 32);
    const pivot = raw.pivot || { x: shape.x, y: shape.y };
    shape.pivot = {
      x: finite(Array.isArray(pivot) ? pivot[0] : pivot.x, shape.x),
      y: finite(Array.isArray(pivot) ? pivot[1] : pivot.y, shape.y),
    };
    shape.angularVelocity = finite(raw.angularVelocity, 0);
    shape.angularDamping = clamp(finite(raw.angularDamping, 0), 0, 30);
    shape.angularStiffness = clamp(finite(raw.angularStiffness, 0), 0, 50);
    shape.gravityScale = clamp(finite(raw.gravityScale, 1), -5, 5);
    shape.density = clamp(finite(raw.density, 0.3), 0.001, 2000);
    if (Array.isArray(raw.boundsX) && raw.boundsX.length === 2) {
      const a = finite(raw.boundsX[0], -1e6);
      const b = finite(raw.boundsX[1], 1e6);
      shape.boundsX = [Math.min(a, b), Math.max(a, b)];
    }
  }

  return shape;
}

/**
 * Sanitize an untrusted map object. Returns a plain map ready for simulation
 * and rendering. Never throws.
 */
function normalizeMap(raw) {
  const width = clamp(finite(raw && raw.width, 1200), 480, 2400);
  const height = clamp(finite(raw && raw.height, 820), 360, 1600);
  const spawns = Array.isArray(raw && raw.spawns)
    ? raw.spawns
        .slice(0, 16)
        .map((spawn) => {
          const [x, y] = normalizePoint(spawn, [width / 2, height / 3]);
          return {
            x: clamp(x, 20, width - 20),
            y: clamp(y, 20, height - 20),
          };
        })
    : [];
  const shapes = Array.isArray(raw && raw.shapes)
    ? raw.shapes
        .slice(0, 120)
        .map((shape, index) => sanitizeShape(shape, index))
        .filter(Boolean)
    : [];

  let nativeMap;
  if (
    raw &&
    raw.nativeMap &&
    typeof raw.nativeMap === "object" &&
    !Array.isArray(raw.nativeMap) &&
    raw.nativeMap.physics &&
    typeof raw.nativeMap.physics === "object" &&
    raw.nativeMap.s &&
    Array.isArray(raw.nativeMap.spawns) &&
    Array.isArray(raw.nativeMap.physics.shapes) &&
    raw.nativeMap.physics.shapes.length <= 256
  ) {
    try {
      nativeMap = JSON.parse(JSON.stringify(raw.nativeMap));
    } catch (e) {
      nativeMap = undefined;
    }
  }

  return {
    ...(raw && raw.id ? { id: cleanText(raw.id, "custom", 64) } : {}),
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: cleanText(raw && raw.name, "Unnamed Map", 40),
    author: cleanText(raw && raw.author, "Anonymous", 40),
    description: cleanText(raw && raw.description, "", 160),
    width,
    height,
    gravity: clamp(finite(raw && raw.gravity, 620), 0, 1200),
    spawns,
    shapes,
    ...(nativeMap ? { nativeMap } : {}),
  };
}

function validateMap(raw) {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Map must be an object." };
  }
  if (raw.format !== MAP_FORMAT) {
    return { ok: false, error: "Not a Bounce map." };
  }
  if (raw.version !== MAP_VERSION) {
    return { ok: false, error: "Unsupported Bounce map version." };
  }
  if (!Array.isArray(raw.shapes) || raw.shapes.length === 0) {
    return { ok: false, error: "Map needs at least one platform." };
  }
  if (raw.shapes.length > 120) {
    return { ok: false, error: "Map has too many shapes (max 120)." };
  }
  if (!Array.isArray(raw.spawns) || raw.spawns.length === 0) {
    return { ok: false, error: "Map needs at least one spawn point." };
  }
  const map = normalizeMap(raw);
  return { ok: true, map };
}

function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToUtf8(encoded) {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function encodeMapCode(raw) {
  const map = normalizeMap(raw);
  return MAP_CODE_PREFIX + utf8ToBase64(JSON.stringify(map));
}

function decodeMapCode(code) {
  const text = String(code || "").trim();
  if (!text) return { ok: false, error: "Map code is empty." };
  try {
    let json;
    if (text.startsWith(MAP_CODE_PREFIX)) {
      json = base64ToUtf8(text.slice(MAP_CODE_PREFIX.length));
    } else {
      json = text;
    }
    const raw = JSON.parse(json);
    return validateMap(raw);
  } catch (e) {
    return { ok: false, error: "Could not read map code." };
  }
}

/**
 * Resolve a map identifier: either a bundled map id, a map code, or raw JSON.
 */
function resolveMap(identifier) {
  if (identifier && typeof identifier === "object") {
    return validateMap(identifier);
  }
  const text = String(identifier || "").trim();
  if (!text) return { ok: false, error: "No map selected." };
  const bundled = DEFAULT_MAPS.find((map) => map.id === text);
  if (bundled) return { ok: true, map: normalizeMap(bundled) };
  return decodeMapCode(text);
}

function getShapeTransform(shape, time) {
  let x = shape.x;
  let y = shape.y;
  let angle = shape.angle || 0;
  let scale = 1;
  if (shape.moving) {
    const w = (Math.PI * 2) / Math.max(0.5, shape.moving.period || 6);
    const s = Math.sin(w * time + (shape.moving.phase || 0));
    if (shape.moving.axis === "x") x += shape.moving.amplitude * s;
    else if (shape.moving.axis === "y") y += shape.moving.amplitude * s;
    else if (shape.moving.axis === "rotate") angle += shape.moving.amplitude * s;
  }
  if (shape.sink) {
    y += (shape.sink.speed || 0) * time;
    if (shape.sink.shrink) {
      scale = Math.max(0.05, 1 - shape.sink.shrink * time);
    }
  }
  return { x, y, angle, scale };
}

function getShapeVelocity(shape, time) {
  let x = 0;
  let y = 0;
  let angular = 0;
  if (shape.moving) {
    const w = (Math.PI * 2) / Math.max(0.5, shape.moving.period || 6);
    const c = Math.cos(w * time + (shape.moving.phase || 0));
    if (shape.moving.axis === "x") x = shape.moving.amplitude * w * c;
    else if (shape.moving.axis === "y") y = shape.moving.amplitude * w * c;
    else if (shape.moving.axis === "rotate")
      angular = shape.moving.amplitude * w * c;
  }
  if (shape.sink) y += shape.sink.speed || 0;
  return { x, y, angular };
}

// --- bundled maps -----------------------------------------------------------

const MAP_WIDTH = 1200;
const MAP_HEIGHT = 820;
// The classic Flash bonk maps were authored in the 730x500 logical view.
// Scale the decoded native geometry around the map centre for our canvas.
const DISPLAY_SCALE = 1200 / 730;
const DISPLAY_CX = 600;
const DISPLAY_CY = 410;
const RAW_WIDTH = 730;
const RAW_HEIGHT = 500;

function round2(value) {
  return Math.round(value * 100) / 100;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function rawToDisplayX(rawX) {
  return round2(DISPLAY_CX + rawX * DISPLAY_SCALE);
}

function rawToDisplayY(rawY) {
  return round2(DISPLAY_CY + rawY * DISPLAY_SCALE);
}

function displayToRawX(displayX) {
  return (displayX - DISPLAY_CX) / DISPLAY_SCALE;
}

function displayToRawY(displayY) {
  return (displayY - DISPLAY_CY) / DISPLAY_SCALE;
}

function rawPointToDisplay(point, bodyX = 0, bodyY = 0, bodyAngle = 0) {
  const c = Math.cos(bodyAngle);
  const s = Math.sin(bodyAngle);
  const wx = bodyX + point[0] * c - point[1] * s;
  const wy = bodyY + point[0] * s + point[1] * c;
  return [rawToDisplayX(wx), rawToDisplayY(wy)];
}

function colorIntToHex(value) {
  const int = Math.max(0, Math.min(0xffffff, Math.floor(finite(value, 0))));
  return `#${int.toString(16).padStart(6, "0")}`;
}

function hexToColorInt(value) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(value || ""));
  return match ? parseInt(match[1], 16) : 0x5c7cfa;
}

/**
 * Convert an exact decoded bonk.io native map into the display/editor map
 * schema used by the client, keeping the original native map for physics.
 */
function nativeMapToDisplayMap(entry) {
  const raw = JSON.parse(JSON.stringify(entry.raw));
  const physics = raw.physics || {};
  const rawShapes = Array.isArray(physics.shapes) ? physics.shapes : [];
  const rawFixtures = Array.isArray(physics.fixtures) ? physics.fixtures : [];
  const rawBodies = Array.isArray(physics.bodies) ? physics.bodies : [];
  const ownerByFixture = new Map();
  rawBodies.forEach((body, bodyIndex) => {
    for (const fixtureIndex of body.fx || []) ownerByFixture.set(fixtureIndex, bodyIndex);
  });
  const shapes = [];
  rawFixtures.forEach((fixture, fixtureIndex) => {
    if (!fixture) return;
    const shape = rawShapes[fixture.sh];
    if (!shape) return;
    const bodyIndex = ownerByFixture.get(fixtureIndex);
    const body = rawBodies[bodyIndex] || { p: [0, 0], a: 0, s: {} };
    const bodyP = body.p || [0, 0];
    const bodyAngle = Number(body.a) || 0;
    const localCenter = shape.c || [0, 0];
    const [x, y] = rawPointToDisplay(localCenter, bodyP[0], bodyP[1], bodyAngle);
    const angle = round3(bodyAngle + (Number(shape.a) || 0));
    const base = {
      id: `f${fixtureIndex}`,
      x,
      y,
      angle,
      bounce: clamp(
        finite(
          fixture.re !== null && fixture.re !== undefined ? fixture.re : body.s && body.s.re,
          0.8
        ),
        0,
        10
      ),
      friction: clamp(
        Math.abs(
          finite(
            fixture.fr !== null && fixture.fr !== undefined
              ? fixture.fr
              : body.s && body.s.fric,
            0.5
          )
        ),
        0,
        10
      ),
      death: Boolean(fixture.d),
      grapple: !fixture.ng,
      color: colorIntToHex(fixture.f),
    };
    if (shape.type === "bx") {
      shapes.push({
        ...base,
        type: "rect",
        width: round2(shape.w * DISPLAY_SCALE),
        height: round2(shape.h * DISPLAY_SCALE),
      });
    } else if (shape.type === "ci") {
      shapes.push({
        ...base,
        type: "circle",
        radius: round2(shape.r * DISPLAY_SCALE),
      });
    } else if (shape.type === "po") {
      const scale = Number(shape.s) || 1;
      shapes.push({
        ...base,
        type: "poly",
        points: (shape.v || []).map(([vx, vy]) => [
          round2(vx * scale * DISPLAY_SCALE),
          round2(vy * scale * DISPLAY_SCALE),
        ]),
      });
    }
  });

  // Order spawns from the centre outward in symmetric pairs so 2-player
  // rounds start on opposite sides.
  const rawSpawns = (Array.isArray(raw.spawns) ? raw.spawns : [])
    .map((spawn, index) => ({ spawn, index }))
    .sort((a, b) => {
      const da = Math.abs(a.spawn.x) + Math.abs(a.spawn.y) * 0.01;
      const db = Math.abs(b.spawn.x) + Math.abs(b.spawn.y) * 0.01;
      return da - db || a.spawn.x - b.spawn.x || a.index - b.index;
    })
    .map(({ spawn }) => ({
      x: rawToDisplayX(finite(spawn.x, 0)),
      y: rawToDisplayY(finite(spawn.y, -50)),
    }));

  return normalizeMap({
    id: entry.id,
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: entry.name,
    author: entry.author,
    description: entry.description,
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 620,
    spawns: rawSpawns,
    shapes,
    nativeMap: raw,
  });
}

function rect(id, x, y, width, height, extra = {}) {
  return { id, type: "rect", x, y, width, height, ...extra };
}

// Classic's wiki/current bonk layout: one lime platform centered below the
// eight spawns. It is authored here and converted to a native pinned body by
// toNativeMap(), so it uses the exact same native Box2D solver as the other
// maps while keeping the current bonk.io Classic layout.
const CLASSIC_MAP = {
  id: "classic-chaz",
  format: MAP_FORMAT,
  version: MAP_VERSION,
  name: "Classic",
  author: "Chaz (bonk.io)",
  description:
    "bonk.io's Classic map: one bouncy lime-green platform that tips and rotates around its centre when players push it.",
  width: MAP_WIDTH,
  height: MAP_HEIGHT,
  gravity: 620,
  spawns: [
    { x: 508, y: 409 },
    { x: 689, y: 409 },
    { x: 442, y: 409 },
    { x: 755, y: 409 },
    { x: 376, y: 409 },
    { x: 821, y: 409 },
    { x: 310, y: 409 },
    { x: 888, y: 409 },
  ],
  shapes: [
    rect("classic-platform", 597, 491, 646, 22, {
      color: "#8bc34a",
      bounce: 0.8,
      friction: 0.5,
      density: 0.3,
      bodyId: "classic-platform",
      pivot: { x: 597, y: 491 },
      angularDamping: 0.25,
      angularStiffness: 0.35,
      gravityScale: 0,
    }),
  ],
};

const TWIN_SPIN_MAP = {
  id: "twin-spin-chaz",
  format: MAP_FORMAT,
  version: MAP_VERSION,
  name: "Twin Spin",
  author: "Chaz (bonk.io)",
  description:
    "bonk.io map by Chaz. Two separate spinning platforms — a light yellow-green one and a tan one — with four spawns above each.",
  width: MAP_WIDTH,
  height: MAP_HEIGHT,
  gravity: 620,
  spawns: [
    { x: 352, y: 326 },
    { x: 846, y: 326 },
    { x: 352, y: 193 },
    { x: 846, y: 193 },
    { x: 187, y: 326 },
    { x: 1011, y: 325 },
    { x: 517, y: 326 },
    { x: 681, y: 325 },
  ],
  shapes: [
    rect("twin-left", 351, 488, 461, 24, {
      color: "#cff0a1",
      bounce: 0.8,
      friction: 0.5,
      density: 0.3,
      bodyId: "twin-left",
      pivot: { x: 351, y: 488 },
      angularDamping: 0.5,
      angularStiffness: 1.2,
      gravityScale: 0,
    }),
    rect("twin-right", 847, 488, 458, 24, {
      color: "#ceb482",
      bounce: 0.8,
      friction: 0.5,
      density: 0.3,
      bodyId: "twin-right",
      pivot: { x: 847, y: 488 },
      angularDamping: 0.5,
      angularStiffness: 1.2,
      gravityScale: 0,
    }),
  ],
};

const DEFAULT_MAPS = [
  normalizeMap(CLASSIC_MAP),
  ...NATIVE_MAPS.filter((entry) => entry.id !== "classic-chaz")
    .map((entry) => nativeMapToDisplayMap(entry))
    .sort((a, b) => {
      const order = { Overhead: 0, "Duck and Cover": 1, Meridian: 2, Climb: 3 };
      return (order[a.name] ?? 9) - (order[b.name] ?? 9);
    }),
  normalizeMap(TWIN_SPIN_MAP),
];

/**
 * Return a raw authored bonk.io native map. Bundled maps carry their exact
 * decoded record; custom editor maps are converted to native bodies/shapes/
 * fixtures/joints with the same 12 px/m bonk scale.
 */
function toNativeMap(rawMap) {
  const map = normalizeMap(rawMap);
  if (map.nativeMap) return JSON.parse(JSON.stringify(map.nativeMap));
  const ppm = 12;
  const rawShapes = [];
  const rawFixtures = [];
  const rawBodies = [];
  const rawJoints = [];
  const bodyGroups = new Map();
  const bodyIndexForShape = [];

  function getOrCreateBody(shape) {
    const hasDynamic = Boolean(shape.bodyId);
    const key = hasDynamic ? `body:${shape.bodyId}` : `shape:${rawBodies.length}`;
    if (bodyGroups.has(key)) return bodyGroups.get(key);
    const rawX = displayToRawX(shape.x);
    const rawY = displayToRawY(shape.y);
    let position = [rawX, rawY];
    let angle = Number(shape.angle) || 0;
    let type = "s";
    const bodySettings = {
      type: "s",
      n: shape.id || "",
      fric: clamp(finite(shape.friction, 0.5), 0, 10),
      fricp: false,
      re: clamp(finite(shape.bounce, 0.8), 0, 10),
      de: clamp(finite(shape.density, 0.3), 0.0001, 1000),
      ld: 0,
      ad: 0,
      fr: false,
      bu: false,
      f_c: 1,
      f_p: true,
      f_1: true,
      f_2: true,
      f_3: true,
      f_4: true,
    };
    if (hasDynamic) {
      const pivot = shape.pivot || { x: shape.x, y: shape.y };
      position = [displayToRawX(pivot.x), displayToRawY(pivot.y)];
      angle = 0;
      type = "d";
      bodySettings.type = "d";
      bodySettings.ad = clamp(finite(shape.angularDamping, 0), 0, 100);
      bodySettings.ld = clamp(finite(shape.linearDamping, 0), 0, 100);
    }
    const bodyIndex = rawBodies.length;
    rawBodies.push({
      p: position,
      a: angle,
      lv: hasDynamic ? [0, 0] : [0, 0],
      av: hasDynamic ? finite(shape.angularVelocity, 0) : 0,
      cf: { x: 0, y: 0, w: true, ct: 0 },
      fx: [],
      fz: { on: false, x: 0, y: 0, d: true, p: true, a: true, t: 0, cf: 0 },
      s: bodySettings,
    });
    if (hasDynamic) {
      rawJoints.push({
        type: "rv",
        d: {
          la: 0,
          ua: 0,
          mmt: 0,
          ms: 0,
          el: false,
          em: true,
          cc: false,
          bf: 0,
          dl: true,
        },
        ba: bodyIndex,
        bb: -1,
        aa: [0, 0],
      });
    }
    const entry = { bodyIndex, hasDynamic };
    bodyGroups.set(key, entry);
    return entry;
  }

  map.shapes.forEach((shape) => {
    const group = getOrCreateBody(shape);
    const body = rawBodies[group.bodyIndex];
    const shapeIndex = rawShapes.length;
    const rawX = displayToRawX(shape.x);
    const rawY = displayToRawY(shape.y);
    if (group.hasDynamic) {
      const localX = rawX - body.p[0];
      const localY = rawY - body.p[1];
      if (shape.type === "rect") {
        rawShapes.push({
          type: "bx",
          w: shape.width / DISPLAY_SCALE,
          h: shape.height / DISPLAY_SCALE,
          c: [localX, localY],
          a: Number(shape.angle) || 0,
          sk: false,
        });
      } else if (shape.type === "circle") {
        rawShapes.push({
          type: "ci",
          r: shape.radius / DISPLAY_SCALE,
          c: [localX, localY],
          sk: false,
        });
      } else {
        rawShapes.push({
          type: "po",
          v: (shape.points || []).map(([x, y]) => [
            x / DISPLAY_SCALE,
            y / DISPLAY_SCALE,
          ]),
          s: 1,
          a: Number(shape.angle) || 0,
          c: [localX, localY],
        });
      }
    } else if (shape.type === "rect") {
      rawShapes.push({
        type: "bx",
        w: shape.width / DISPLAY_SCALE,
        h: shape.height / DISPLAY_SCALE,
        c: [0, 0],
        a: 0,
        sk: false,
      });
    } else if (shape.type === "circle") {
      rawShapes.push({
        type: "ci",
        r: shape.radius / DISPLAY_SCALE,
        c: [0, 0],
        sk: false,
      });
    } else {
      rawShapes.push({
        type: "po",
        v: (shape.points || []).map(([x, y]) => [
          x / DISPLAY_SCALE,
          y / DISPLAY_SCALE,
        ]),
        s: 1,
        a: 0,
        c: [0, 0],
      });
    }
    const fixtureIndex = rawFixtures.length;
    rawFixtures.push({
      sh: shapeIndex,
      n: "",
      fr: null,
      fp: null,
      re: null,
      de: null,
      f: hexToColorInt(shape.color),
      d: Boolean(shape.death),
      np: false,
      ng: shape.grapple === false,
      ig: false,
    });
    body.fx.push(fixtureIndex);
    bodyIndexForShape.push(group.bodyIndex);
  });

  const rawSpawns = map.spawns.map((spawn, index) => {
    const rawX = displayToRawX(spawn.x);
    const rawY = displayToRawY(spawn.y);
    return {
      x: rawX,
      y: rawY,
      xv: 0,
      yv: 0,
      priority: 100 - index,
      r: false,
      f: true,
      b: false,
      gr: false,
      ye: false,
      n: "",
    };
  });

  return {
    v: 1,
    s: { re: false, nc: false, pq: 1, gd: 25, fl: false },
    physics: {
      ppm,
      shapes: rawShapes,
      fixtures: rawFixtures,
      bodies: rawBodies,
      bro: rawBodies.map((_, index) => rawBodies.length - 1 - index),
      joints: rawJoints,
    },
    spawns: rawSpawns,
    capZones: [],
    m: {
      a: map.author,
      n: map.name,
      dbv: 2,
      dbid: -1,
      authid: -1,
      date: "",
      rxid: 0,
      rxn: "",
      rxa: "",
      rxdb: 1,
      cr: [],
      pub: false,
      mo: "",
    },
  };
}

const DEFAULT_MAP_IDS = DEFAULT_MAPS.map((map) => map.id);

module.exports = {
  MAP_FORMAT,
  MAP_VERSION,
  MAP_CODE_PREFIX,
  BOUNCE_MODES,
  BOUNCE_MODE_INFO,
  DEFAULT_MAPS,
  DEFAULT_MAP_IDS,
  normalizeMode,
  normalizeMap,
  validateMap,
  encodeMapCode,
  decodeMapCode,
  resolveMap,
  toNativeMap,
  nativeMapToDisplayMap,
  getShapeTransform,
  getShapeVelocity,
  DISPLAY_SCALE,
  DISPLAY_CX,
  DISPLAY_CY,
  RAW_WIDTH,
  RAW_HEIGHT,
};
