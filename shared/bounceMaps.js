// Bounce maps: schema, validation, codec and the bundled default maps.
//
// Bounce is UltiMafia's recreation of bonk.io. The bundled layouts are
// simplified adaptations inspired by well-known community maps; the original
// map creators are credited on each map and in the game UI.
//
// Map format reference: https://github.com/UnmatchedBracket/DemystifyBonk
// (MAPFORMAT.md) and https://github.com/PixelMelt/bonk-map.
//
// This module is intentionally dependency-free so both the Node game server
// and the React client can import it.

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
  if (raw === "deatharrows" || raw === "deatharrows") return "Death Arrows";
  if (raw === "death arrows") return "Death Arrows";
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
  const axis = ["x", "y", "rotate"].includes(moving.axis)
    ? moving.axis
    : "x";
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
    bounce: clamp(finite(raw.bounce, 0.35), 0, 1),
    friction: clamp(finite(raw.friction, 0.4), 0, 1),
    death: Boolean(raw.death),
    grapple: raw.grapple !== false,
    color: cleanColor(raw.color, type === "circle" ? "#f08c00" : "#5c7cfa"),
  };

  if (type === "rect") {
    shape.width = clamp(finite(raw.width, 200), 8, 2000);
    shape.height = clamp(finite(raw.height, 28), 8, 2000);
  } else if (type === "circle") {
    shape.radius = clamp(finite(raw.radius, 60), 8, 1000);
  } else if (type === "poly") {
    const vertices = Array.isArray(raw.points) ? raw.points.slice(0, 16) : [];
    if (vertices.length < 3) return null;
    shape.points = vertices.map((point, pointIndex) =>
      normalizePoint(point, [pointIndex, 0])
    );
  }

  const moving = sanitizeMoving(raw.moving);
  if (moving) shape.moving = moving;
  return shape;
}

/**
 * Sanitize an untrusted map object. Returns a plain map ready for simulation
 * and rendering. Never throws.
 */
function normalizeMap(raw) {
  const width = clamp(finite(raw && raw.width, 1200), 480, 2400);
  const height = clamp(finite(raw && raw.height, 800), 360, 1600);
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

  return {
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: cleanText(raw && raw.name, "Unnamed Map", 40),
    author: cleanText(raw && raw.author, "Anonymous", 40),
    description: cleanText(raw && raw.description, "", 160),
    width,
    height,
    gravity: clamp(finite(raw && raw.gravity, 380), 0, 900),
    spawns,
    shapes,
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
  if (shape.moving) {
    const w = (Math.PI * 2) / Math.max(0.5, shape.moving.period || 6);
    const s = Math.sin(w * time + (shape.moving.phase || 0));
    if (shape.moving.axis === "x") x += shape.moving.amplitude * s;
    else if (shape.moving.axis === "y") y += shape.moving.amplitude * s;
    else if (shape.moving.axis === "rotate") angle += shape.moving.amplitude * s;
  }
  return { x, y, angle };
}

function getShapeVelocity(shape, time) {
  if (!shape.moving) return { x: 0, y: 0, angular: 0 };
  const w = (Math.PI * 2) / Math.max(0.5, shape.moving.period || 6);
  const c = Math.cos(w * time + (shape.moving.phase || 0));
  if (shape.moving.axis === "x") {
    return { x: shape.moving.amplitude * w * c, y: 0, angular: 0 };
  }
  if (shape.moving.axis === "y") {
    return { x: 0, y: shape.moving.amplitude * w * c, angular: 0 };
  }
  return { x: 0, y: 0, angular: shape.moving.amplitude * w * c };
}

const MAP_WIDTH = 1200;
const MAP_HEIGHT = 800;

function rect(id, x, y, width, height, extra = {}) {
  return { id, type: "rect", x, y, width, height, ...extra };
}

function circle(id, x, y, radius, extra = {}) {
  return { id, type: "circle", x, y, radius, ...extra };
}

const DEFAULT_MAPS = [
  {
    id: "classic-chaz",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Classic",
    author: "Chaz (bonk.io)",
    description:
      "Adapted from the default bonk.io map Classic by Chaz. A broad central stage with bouncy angled wings.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 380,
    spawns: [
      { x: 420, y: 470 },
      { x: 780, y: 470 },
      { x: 600, y: 430 },
      { x: 330, y: 470 },
      { x: 870, y: 470 },
      { x: 510, y: 470 },
      { x: 690, y: 470 },
      { x: 600, y: 360 },
    ],
    shapes: [
      rect("floor", 600, 560, 820, 36, { bounce: 0.25, color: "#5c7cfa" }),
      rect("left-wing", 250, 470, 260, 24, {
        angle: -0.35,
        bounce: 0.95,
        color: "#38d9a9",
      }),
      rect("right-wing", 950, 470, 260, 24, {
        angle: 0.35,
        bounce: 0.95,
        color: "#38d9a9",
      }),
      rect("left-wall", 95, 330, 28, 340, { bounce: 0.4, color: "#868e96" }),
      rect("right-wall", 1105, 330, 28, 340, { bounce: 0.4, color: "#868e96" }),
      circle("center-bumper", 600, 470, 58, {
        bounce: 0.85,
        color: "#f08c00",
      }),
      rect("spike-floor", 600, 785, 1200, 30, {
        death: true,
        color: "#fa5252",
      }),
      circle("left-bumper", 360, 300, 34, {
        bounce: 0.9,
        color: "#f08c00",
      }),
      circle("right-bumper", 840, 300, 34, {
        bounce: 0.9,
        color: "#f08c00",
      }),
    ],
  },
  {
    id: "overhead-chaz",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Overhead",
    author: "Chaz (bonk.io)",
    description:
      "Adapted from Overhead by Chaz. Fight underneath a low ceiling with open side lanes.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 380,
    spawns: [
      { x: 400, y: 580 },
      { x: 800, y: 580 },
      { x: 600, y: 580 },
      { x: 300, y: 580 },
      { x: 900, y: 580 },
      { x: 500, y: 580 },
      { x: 700, y: 580 },
      { x: 600, y: 520 },
    ],
    shapes: [
      rect("floor", 600, 680, 900, 40, { bounce: 0.3, color: "#5c7cfa" }),
      rect("ceiling", 600, 260, 760, 40, { bounce: 0.3, color: "#748ffc" }),
      rect("left-wall", 150, 470, 32, 380, { bounce: 0.5, color: "#868e96" }),
      rect("right-wall", 1050, 470, 32, 380, { bounce: 0.5, color: "#868e96" }),
      rect("left-ledge", 270, 430, 220, 24, { color: "#38d9a9" }),
      rect("right-ledge", 930, 430, 220, 24, { color: "#38d9a9" }),
      rect("ceiling-bumper", 600, 282, 240, 18, {
        bounce: 0.95,
        color: "#f08c00",
      }),
      rect("spike-pit", 600, 785, 1200, 30, {
        death: true,
        color: "#fa5252",
      }),
    ],
  },
  {
    id: "twin-spin-chaz",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Twin Spin",
    author: "Chaz (bonk.io)",
    description:
      "Adapted from Twin Spin by Chaz. Two rotating bars sweep the arena around a central pillar.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 380,
    spawns: [
      { x: 260, y: 600 },
      { x: 940, y: 600 },
      { x: 260, y: 330 },
      { x: 940, y: 330 },
      { x: 600, y: 680 },
      { x: 600, y: 170 },
      { x: 420, y: 600 },
      { x: 780, y: 600 },
    ],
    shapes: [
      rect("floor", 600, 690, 980, 34, { bounce: 0.25, color: "#5c7cfa" }),
      rect("left-wall", 130, 430, 28, 420, { color: "#868e96" }),
      rect("right-wall", 1070, 430, 28, 420, { color: "#868e96" }),
      circle("hub", 600, 430, 68, { bounce: 0.5, color: "#495057" }),
      rect("left-arm", 600, 430, 360, 22, {
        angle: 0,
        moving: { axis: "rotate", amplitude: 1.35, period: 7, phase: 0 },
        bounce: 0.55,
        color: "#38d9a9",
      }),
      rect("right-arm", 600, 430, 360, 22, {
        angle: 0,
        moving: { axis: "rotate", amplitude: 1.35, period: 7, phase: Math.PI },
        bounce: 0.55,
        color: "#38d9a9",
      }),
      rect("spike-pit", 600, 785, 1200, 30, {
        death: true,
        color: "#fa5252",
      }),
    ],
  },
  {
    id: "duck-and-cover-jonesreal",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Duck and Cover",
    author: "JonesReal (bonk.io)",
    description:
      "Adapted from Duck and Cover by JonesReal. Duck behind the cover blocks or take the high ground.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 380,
    spawns: [
      { x: 280, y: 480 },
      { x: 920, y: 480 },
      { x: 600, y: 360 },
      { x: 390, y: 360 },
      { x: 810, y: 360 },
      { x: 600, y: 620 },
      { x: 480, y: 480 },
      { x: 720, y: 480 },
    ],
    shapes: [
      rect("floor", 600, 660, 900, 36, { bounce: 0.3, color: "#5c7cfa" }),
      rect("left-wall", 170, 430, 30, 420, { color: "#868e96" }),
      rect("right-wall", 1030, 430, 30, 420, { color: "#868e96" }),
      rect("left-cover", 390, 540, 34, 200, { bounce: 0.4, color: "#38d9a9" }),
      rect("right-cover", 810, 540, 34, 200, { bounce: 0.4, color: "#38d9a9" }),
      rect("top-catwalk", 600, 380, 420, 28, { color: "#748ffc" }),
      rect("catwalk-gap-left", 330, 380, 120, 22, { color: "#748ffc" }),
      rect("catwalk-gap-right", 870, 380, 120, 22, { color: "#748ffc" }),
      circle("top-bumper", 600, 240, 40, { bounce: 0.9, color: "#f08c00" }),
      rect("spike-pit", 600, 785, 1200, 30, {
        death: true,
        color: "#fa5252",
      }),
    ],
  },
  {
    id: "meridian-fantao",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Meridian",
    author: "Fantao (bonk.io)",
    description:
      "Adapted from Meridian by Fantao. A tall divider splits the arena with openings at the top and bottom.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 380,
    spawns: [
      { x: 330, y: 600 },
      { x: 870, y: 600 },
      { x: 330, y: 360 },
      { x: 870, y: 360 },
      { x: 600, y: 230 },
      { x: 600, y: 700 },
      { x: 330, y: 480 },
      { x: 870, y: 480 },
    ],
    shapes: [
      rect("floor", 600, 710, 980, 34, { bounce: 0.25, color: "#5c7cfa" }),
      rect("left-wall", 140, 450, 28, 440, { color: "#868e96" }),
      rect("right-wall", 1060, 450, 28, 440, { color: "#868e96" }),
      rect("meridian-top", 600, 360, 30, 300, { bounce: 0.3, color: "#495057" }),
      rect("meridian-bottom", 600, 610, 30, 120, { bounce: 0.3, color: "#495057" }),
      rect("left-ramp", 290, 520, 230, 22, {
        angle: -0.28,
        color: "#38d9a9",
      }),
      rect("right-ramp", 910, 520, 230, 22, {
        angle: 0.28,
        color: "#38d9a9",
      }),
      rect("top-bridge", 600, 200, 360, 24, { color: "#748ffc" }),
      rect("spike-pit", 600, 785, 1200, 30, {
        death: true,
        color: "#fa5252",
      }),
    ],
  },
  {
    id: "climb-fantao",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Climb",
    author: "Fantao (bonk.io)",
    description:
      "Adapted from Climb by Fantao. A staggered staircase where height is everything.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 380,
    spawns: [
      { x: 250, y: 650 },
      { x: 950, y: 650 },
      { x: 400, y: 520 },
      { x: 800, y: 520 },
      { x: 600, y: 370 },
      { x: 600, y: 630 },
      { x: 250, y: 470 },
      { x: 950, y: 470 },
    ],
    shapes: [
      rect("step-1", 240, 700, 380, 30, { bounce: 0.3, color: "#5c7cfa" }),
      rect("step-2", 430, 590, 320, 26, { color: "#748ffc" }),
      rect("step-3", 600, 490, 320, 26, { color: "#748ffc" }),
      rect("step-4", 790, 390, 320, 26, { color: "#748ffc" }),
      rect("step-5", 960, 700, 380, 30, { bounce: 0.3, color: "#5c7cfa" }),
      rect("top-perch", 870, 240, 300, 26, { color: "#38d9a9" }),
      rect("left-wall", 90, 470, 26, 460, { color: "#868e96" }),
      rect("right-wall", 1110, 470, 26, 460, { color: "#868e96" }),
      rect("spike-valley", 600, 785, 1200, 30, {
        death: true,
        color: "#fa5252",
      }),
    ],
  },
];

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
  getShapeTransform,
  getShapeVelocity,
};
