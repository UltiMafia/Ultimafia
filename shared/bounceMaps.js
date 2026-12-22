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

  return {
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

// The classic Flash bonk maps were authored in a ~730-unit wide view. Scale
// the decoded native geometry by 1200 / 730 around the map centre.
const S = 1200 / 730;
const CX = 600;
const CY = 410;
function xN(nativeX) {
  return Math.round((CX + nativeX * S) * 100) / 100;
}
function yN(nativeY) {
  return Math.round((CY + nativeY * S) * 100) / 100;
}
function sz(native) {
  return Math.round(native * S * 100) / 100;
}

const CLASSIC_COLOR = "#8bc34a";
const TAN_COLOR = "#aea975";
const RED_COLOR = "#c93c3e";
const DARK_RED_COLOR = "#5a1b1c";
const GREEN_COLOR = "#58b173";
const MERIDIAN_RED = "#c44d58";
const MERIDIAN_TAN = "#cdb380";

function rect(id, x, y, width, height, extra = {}) {
  return { id, type: "rect", x, y, width, height, ...extra };
}

const DEFAULT_MAPS = [
  {
    id: "classic-chaz",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Classic",
    author: "Chaz (bonk.io)",
    description:
      "bonk.io's default map. One bouncy lime-green platform that tips and rotates around its centre when players push it.",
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
        color: CLASSIC_COLOR,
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
  },
  {
    id: "overhead-chaz",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Overhead",
    author: "Chaz (Official)",
    description:
      "bonk.io map by Official/Chaz. A static green stage with a tall lime sweeper balanced over a pivot; knock it over and it swings around the stage.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 620,
    spawns: [
      { x: xN(-80), y: yN(0) },
      { x: xN(80), y: yN(0) },
      { x: xN(-130), y: yN(0) },
      { x: xN(130), y: yN(0) },
      { x: xN(-180), y: yN(0) },
      { x: xN(180), y: yN(0) },
    ],
    shapes: [
      rect("stage", xN(0), yN(220), sz(400), sz(20), {
        color: GREEN_COLOR,
        bounce: 0.8,
        friction: 0.5,
      }),
      rect("sweeper", xN(0), yN(-135), sz(30), sz(180), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        density: 0.3,
        bodyId: "sweeper",
        pivot: { x: xN(0), y: yN(-10) },
        angularDamping: 0.18,
        gravityScale: 1,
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
  },
  {
    id: "duck-and-cover-jonesreal",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Duck and Cover",
    author: "JonesReal (bonk.io)",
    description:
      "bonk.io map by JonesReal. Hide behind cover while the red 'bus' sweeps across on a huge rotating arm every few seconds.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 620,
    spawns: [
      { x: xN(-30), y: yN(208) },
      { x: xN(30), y: yN(208) },
      { x: xN(-100), y: yN(208) },
      { x: xN(100), y: yN(208) },
      { x: xN(-200), y: yN(208) },
      { x: xN(200), y: yN(208) },
      { x: xN(-300), y: yN(208) },
      { x: xN(300), y: yN(208) },
    ],
    shapes: [
      // The bus: a small red rectangle on a 9930-unit rotating arm below.
      rect("bus", xN(0), yN(120), sz(60), sz(120), {
        color: RED_COLOR,
        bounce: 1,
        friction: 0.5,
        density: 0.3,
        bodyId: "bus",
        pivot: { x: xN(0), y: yN(10050) },
        angularVelocity: 500 / 9930,
        angularDamping: 0,
        gravityScale: 0,
        boundsX: [xN(-959), xN(2182)],
      }),
      // Long cover bar across the middle of the screen.
      rect("cover", xN(0), yN(30), sz(1600), sz(20), {
        color: TAN_COLOR,
        bounce: 0.8,
        friction: 0.5,
      }),
      // Bottom floor and its darker underside.
      rect("floor", xN(0), yN(230), sz(800), sz(20), {
        color: TAN_COLOR,
        bounce: 0.8,
        friction: 0.5,
      }),
      rect("floor-base", xN(0), yN(251), sz(800), sz(20), {
        color: DARK_RED_COLOR,
        bounce: 0.8,
        friction: 0.5,
      }),
      // The red "duck and cover" T structure.
      rect("t-bar", xN(-5), yN(-152), sz(10), sz(110), {
        color: "#c93b3e",
        angle: Math.PI / 2,
        bounce: 0.8,
        friction: 0.5,
      }),
      rect("t-foot", xN(-25), yN(-50), sz(10), sz(40), {
        color: "#c93b3e",
        angle: Math.PI / 2,
        bounce: 0.8,
        friction: 0.5,
      }),
      rect("t-stem", xN(0), yN(-100), sz(10), sz(110), {
        color: "#c93b3e",
        bounce: 0.8,
        friction: 0.5,
      }),
      // Off-screen left/right walls that the bus bounces between.
      rect("left-wall", xN(-999), yN(100), sz(20), sz(400), {
        color: GREEN_COLOR,
        bounce: 1,
        friction: 0.5,
      }),
      rect("right-wall", xN(2222), yN(0), sz(20), sz(1998), {
        color: GREEN_COLOR,
        bounce: 1,
        friction: 0.5,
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
      "bonk.io map by Fantao. Two tan centre bars spin together while red slanted walls and a bowl-shaped floor funnel players to the gaps.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 620,
    spawns: [
      { x: xN(-80), y: yN(-100) },
      { x: xN(80), y: yN(-100) },
      { x: xN(-150), y: yN(-100) },
      { x: xN(150), y: yN(-100) },
      { x: xN(-115), y: yN(-150) },
      { x: xN(115), y: yN(-150) },
      { x: xN(-100), y: yN(100) },
      { x: xN(100), y: yN(100) },
      { x: xN(-35), y: yN(100) },
      { x: xN(35), y: yN(100) },
    ],
    shapes: [
      rect("rotate-left", xN(-120), yN(0), sz(180), sz(14), {
        color: MERIDIAN_TAN,
        bounce: 0.8,
        friction: 0.5,
        density: 0.3,
        bodyId: "meridian-rotate",
        pivot: { x: xN(0), y: yN(0) },
        angularDamping: 0.2,
        angularStiffness: 0.25,
        gravityScale: 0,
      }),
      rect("rotate-right", xN(120), yN(0), sz(180), sz(14), {
        color: MERIDIAN_TAN,
        bounce: 0.8,
        friction: 0.5,
        density: 0.3,
        bodyId: "meridian-rotate",
        pivot: { x: xN(0), y: yN(0) },
        angularDamping: 0.2,
        angularStiffness: 0.25,
        gravityScale: 0,
      }),
      rect("left-wall", xN(-625), yN(-555), sz(1600), sz(240), {
        color: MERIDIAN_RED,
        angle: 1.1344640137963142,
        bounce: 0.8,
        friction: 0.5,
      }),
      rect("right-wall", xN(625), yN(-555), sz(1600), sz(240), {
        color: MERIDIAN_RED,
        angle: -4.276056667386108,
        bounce: 0.8,
        friction: 0.5,
      }),
      rect("bowl-bottom", xN(0), yN(240), sz(244), sz(56), {
        color: MERIDIAN_RED,
        bounce: 0.8,
        friction: 0.5,
      }),
      {
        id: "bowl-left",
        type: "poly",
        x: xN(-70),
        y: yN(255),
        angle: -0.08726646259971647,
        points: [
          [sz(100), 0],
          [sz(-50), sz(87)],
          [sz(-50), sz(-87)],
        ],
        color: MERIDIAN_RED,
        bounce: 0.8,
        friction: 0.5,
      },
      {
        id: "bowl-right",
        type: "poly",
        x: xN(70),
        y: yN(255),
        angle: 3.2288591161895095,
        points: [
          [sz(100), 0],
          [sz(-50), sz(87)],
          [sz(-50), sz(-87)],
        ],
        color: MERIDIAN_RED,
        bounce: 0.8,
        friction: 0.5,
      },
    ],
  },
  {
    id: "climb-fantao",
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: "Climb",
    author: "Fantao (bonk.io)",
    description:
      "bonk.io map by Fantao. The lime floor sinks and shrinks away while small lime platforms fall through the arena; bounce upward to survive.",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    gravity: 620,
    spawns: [-50, 50, -100, 100, -150, 150, -200, 200, 0].map((nativeX) => ({
      x: xN(nativeX),
      y: yN(100),
    })),
    shapes: [
      rect("sinking-floor", xN(0), yN(210), sz(600), sz(120), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 18, shrink: 0.016 },
      }),
      rect("fall-1", xN(60), yN(-350), sz(40), sz(20), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 65, shrink: 0 },
      }),
      rect("fall-2", xN(-180), yN(-450), sz(40), sz(20), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 65, shrink: 0 },
      }),
      rect("fall-3", xN(200), yN(-550), sz(40), sz(20), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 65, shrink: 0 },
      }),
      rect("fall-4", xN(0), yN(-680), sz(100), sz(20), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 65, shrink: 0 },
      }),
      rect("fall-5", xN(-180), yN(-850), sz(40), sz(20), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 65, shrink: 0 },
      }),
      rect("fall-6", xN(-1), yN(-999), sz(100), sz(20), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 65, shrink: 0 },
      }),
      rect("fall-7", xN(250), yN(-800), sz(40), sz(20), {
        color: CLASSIC_COLOR,
        bounce: 0.8,
        friction: 0.5,
        sink: { speed: 65, shrink: 0 },
      }),
      rect("left-wall", xN(-365), yN(0), sz(20), sz(1800), {
        color: GREEN_COLOR,
        bounce: 0.8,
        friction: 0.5,
      }),
      rect("right-wall", xN(365), yN(0), sz(20), sz(1800), {
        color: GREEN_COLOR,
        bounce: 0.8,
        friction: 0.5,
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
