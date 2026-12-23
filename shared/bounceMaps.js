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
// Leave room for the rest of the hosting form under Express's 100 KiB limit.
const MAX_MAP_CODE_LENGTH = 96 * 1024;
const MAX_SHAPES = 120;
const MAX_SPAWNS = 16;
const MAX_VERTICES = 16;
const DEFAULT_GRAVITY = 620;

function isSavedMapId(id) {
  return typeof id === "string" && /^map-[\w-]{1,40}$/.test(id);
}

const BOUNCE_MODES = ["Classic", "Arrows", "Death Arrows", "Grapple"];
const BOUNCE_TEAM_COUNTS = [0, 2, 3, 4];
const TEAM_NAMES = { 2: "Red", 3: "Blue", 4: "Green", 5: "Yellow" };
const TEAM_COLORS = {
  2: "#f44336",
  3: "#2196f3",
  4: "#4caf50",
  5: "#ffeb3b",
};

function normalizeTeams(value) {
  const number = Number(value);
  if (value === true || String(value).toLowerCase() === "true" || String(value).toLowerCase() === "teams") {
    return 2;
  }
  if (!Number.isFinite(number)) return 0;
  if (number <= 0) return 0;
  if (number === 1) return 0;
  return Math.min(4, Math.max(2, Math.floor(number)));
}

const BOUNCE_MODE_INFO = {
  Classic: {
    id: "Classic",
    label: "Classic",
    description: "Last ball standing wins the round.",
  },
  Arrows: {
    id: "Arrows",
    label: "Arrows",
    description: "Hold Z or Y to draw, rotate with Left/Right or A/D, and release to fire. Arrows knock opponents back.",
  },
  "Death Arrows": {
    id: "Death Arrows",
    label: "Death Arrows",
    description: "Hold Z or Y to draw, rotate with Left/Right or A/D, and release to fire. One hit eliminates a player.",
  },
  Grapple: {
    id: "Grapple",
    label: "Grapple",
    description: "Hold Z or Y to grapple a nearby surface. Release to let go. Opponent contact knocks you off.",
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
  if (typeof value !== "number" && typeof value !== "string") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function cleanText(value, fallback, maxLength = 40) {
  const text = (typeof value === "string" ? value : "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  if (!text) return fallback;
  return text.slice(0, maxLength);
}

function cleanColor(value, fallback = "#89c04d") {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value.toLowerCase()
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
    phase: clamp(finite(moving.phase, 0), -100, 100),
  };
}

function sanitizeCapZone(capZone) {
  if (!capZone || typeof capZone !== "object") return undefined;
  return {
    name: cleanText(capZone.name, "Cap Zone", 40),
    type: Math.round(clamp(finite(capZone.type, 1), 1, 5)),
    time: clamp(finite(capZone.time, 10), 0.05, 9999),
  };
}

function sanitizeShape(raw, index, template, legacy) {
  if (!raw || typeof raw !== "object") return null;
  const type = raw.type;
  if (!["rect", "circle", "poly"].includes(type)) return null;

  const shape = {
    id: cleanText(raw.id, `s${index + 1}`, 32),
    type,
    x: clamp(finite(raw.x, 0), -10000, 10000),
    y: clamp(finite(raw.y, 0), -10000, 10000),
    angle: clamp(finite(raw.angle, 0), -100, 100),
    bounce: clamp(finite(raw.bounce, 0.8), 0, 1),
    friction: clamp(finite(raw.friction, 0.5), 0, 1),
    death: Boolean(raw.death),
    grapple: raw.grapple !== false,
    ...(raw.decorative === true ? { decorative: true } : {}),
    color: cleanColor(raw.color, type === "circle" ? "#f08c00" : "#8bc34a"),
  };

  if (type === "rect") {
    shape.width = clamp(finite(raw.width, 200), 4, 4000);
    shape.height = clamp(finite(raw.height, 28), 4, 4000);
  } else if (type === "circle") {
    shape.radius = clamp(finite(raw.radius, 60), 4, 2000);
  } else if (type === "poly") {
    const vertices = Array.isArray(raw.points) ? raw.points.slice(0, MAX_VERTICES) : [];
    if (vertices.length < 3) return null;
    shape.points = vertices.map((point, pointIndex) =>
      normalizePoint(point, [pointIndex, 0]).map((v) => clamp(v, -4000, 4000))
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
  const capZone = sanitizeCapZone(raw.capZone);
  if (capZone) shape.capZone = capZone;

  // A template fixture keeps its authored body, including shared pivots,
  // motors and damping. Choosing a different motion detaches just this shape.
  const fixture = legacy ? Number(shape.id.slice(1)) : raw.nativeIndex;
  if (template && Number.isInteger(fixture) && template.physics.fixtures[fixture] &&
      !shape.moving && !shape.sink && !raw.bodyId) {
    shape.nativeIndex = fixture;
  } else if ((raw.bodyId || raw.dynamic) && !shape.moving && !shape.sink) {
    shape.bodyId = cleanText(raw.bodyId || raw.id, shape.id, 32);
    if (raw.free === true) shape.free = true;
    const pivot = raw.pivot || { x: shape.x, y: shape.y };
    shape.pivot = {
      x: clamp(finite(Array.isArray(pivot) ? pivot[0] : pivot.x, shape.x), -10000, 10000),
      y: clamp(finite(Array.isArray(pivot) ? pivot[1] : pivot.y, shape.y), -10000, 10000),
    };
    shape.angularVelocity = clamp(finite(raw.angularVelocity, 0), -40, 40);
    shape.angularDamping = clamp(finite(raw.angularDamping, 0), 0, 30);
    shape.linearDamping = clamp(finite(raw.linearDamping, 0), 0, 30);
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

// Only shipped records may supply low-level bodies, fixtures and joints.
// Older BNC1 codes embedded the whole record, including metadata.
function mapTemplate(raw) {
  if (raw?.templateId) {
    return NATIVE_MAPS.find((entry) => entry.id === raw.templateId);
  }
  if (!raw?.nativeMap) return undefined;
  try {
    const record = JSON.stringify(raw.nativeMap);
    return NATIVE_MAPS.find((entry) => JSON.stringify(entry.raw) === record);
  } catch {
    return undefined;
  }
}

/**
 * Sanitize an untrusted map object. Returns a plain map ready for simulation
 * and rendering. Never throws.
 */
function normalizeMap(raw) {
  const width = Math.round(clamp(finite(raw?.width, 1200), 480, 2400));
  const height = Math.round(clamp(finite(raw?.height, 820), 360, 1600));
  const template = mapTemplate(raw);
  const legacy = template && !raw.templateId;
  const spawns = Array.isArray(raw && raw.spawns)
    ? raw.spawns
        .slice(0, MAX_SPAWNS)
        .map((spawn, index) => {
          const [x, y] = normalizePoint(spawn, [width / 2, height / 3]);
          const original = legacy && template.raw.spawns.find((s) =>
            rawToDisplayX(s.x) === x && rawToDisplayY(s.y) === y
          );
          const flagKeys = [
            ["ffa", "f"], ["red", "r"], ["blue", "b"], ["green", "gr"], ["yellow", "ye"],
          ];
          const hasFlags = flagKeys.some(([key]) =>
            spawn && spawn[key] !== undefined ||
            original && original[flagKeys.find(([k]) => k === key)[1]] !== undefined
          );
          const flag = (key, originalKey) => {
            if (spawn && spawn[key] !== undefined) return spawn[key] === true;
            if (original && original[originalKey] !== undefined) return original[originalKey] === true;
            return !hasFlags;
          };
          return {
            x: clamp(x, 20, width - 20),
            y: clamp(y, 20, height - 20),
            priority: Math.round(clamp(finite(spawn?.priority, original?.priority ?? 100 - index), -1000, 1000)),
            xv: clamp(finite(spawn?.xv, original?.xv ?? 0), -60, 60),
            yv: clamp(finite(spawn?.yv, original?.yv ?? 0), -60, 60),
            ffa: flag("ffa", "f"),
            red: flag("red", "r"),
            blue: flag("blue", "b"),
            green: flag("green", "gr"),
            yellow: flag("yellow", "ye"),
          };
        })
    : [];
  const shapes = Array.isArray(raw && raw.shapes)
    ? raw.shapes
        .slice(0, MAX_SHAPES)
        .map((shape, index) => sanitizeShape(shape, index, template?.raw, legacy))
        .filter(Boolean)
    : [];

  return {
    ...(raw && raw.id ? { id: cleanText(raw.id, "custom", 64) } : {}),
    format: MAP_FORMAT,
    version: MAP_VERSION,
    name: cleanText(raw && raw.name, "Unnamed Map", 40),
    author: cleanText(raw && raw.author, "Anonymous", 40),
    description: cleanText(raw && raw.description, "", 160),
    width,
    height,
    gravity: clamp(finite(raw?.gravity, DEFAULT_GRAVITY), 0, 1200),
    fly: raw?.fly === true,
    noCollision: raw?.noCollision === true,
    highQuality: raw?.highQuality === true,
    background: cleanColor(raw?.background, "#2c3e50"),
    spawns,
    shapes,
    ...(template ? {
      templateId: template.id,
      nativeMap: JSON.parse(JSON.stringify(template.raw)),
    } : {}),
  };
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function validPoint(point, min, max) {
  const [x, y] = normalizePoint(point, [NaN, NaN]);
  return inRange(x, min, max) && inRange(y, min, max);
}

// Box2D requires a convex polygon with positive area. Testing all vertices
// against each directed edge also rejects self-intersecting star polygons.
function convexWinding(points) {
  let winding = 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    const next = (i + 1) % points.length;
    const dx = points[next][0] - x;
    const dy = points[next][1] - y;
    if (Math.hypot(dx, dy) < 1) return 0;
    for (let j = 0; j < points.length; j++) {
      if (j === i || j === next) continue;
      const cross = dx * (points[j][1] - y) - dy * (points[j][0] - x);
      if (Math.abs(cross) < 1 || (winding && Math.sign(cross) !== winding)) return 0;
      winding = Math.sign(cross);
    }
  }
  return winding;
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
  if (raw.shapes.length > MAX_SHAPES) {
    return { ok: false, error: `Map has too many shapes (max ${MAX_SHAPES}).` };
  }
  if (!Array.isArray(raw.spawns) || raw.spawns.length === 0) {
    return { ok: false, error: "Map needs at least one spawn point." };
  }
  if (raw.spawns.length > MAX_SPAWNS) {
    return { ok: false, error: `Use at most ${MAX_SPAWNS} spawn points.` };
  }
  if (raw.name !== undefined && !cleanText(raw.name, "")) {
    return { ok: false, error: "Give the map a name." };
  }
  if ((raw.width !== undefined && !inRange(raw.width, 480, 2400)) ||
      (raw.height !== undefined && !inRange(raw.height, 360, 1600)) ||
      (raw.gravity !== undefined && !inRange(raw.gravity, 0, 1200))) {
    return { ok: false, error: "Use width 480 to 2400, height 360 to 1600 and gravity 0 to 1200." };
  }
  if (raw.templateId || raw.nativeMap) {
    const template = mapTemplate(raw);
    if (!template || (raw.nativeMap && JSON.stringify(raw.nativeMap) !== JSON.stringify(template.raw))) {
      return { ok: false, error: "This map contains an unsupported physics record." };
    }
  }
  const map = normalizeMap(raw);
  for (let i = 0; i < raw.spawns.length; i++) {
    const point = raw.spawns[i];
    const [x, y] = normalizePoint(point, [NaN, NaN]);
    if (!inRange(x, 20, map.width - 20) || !inRange(y, 20, map.height - 20)) {
      return { ok: false, error: `Move spawn ${i + 1} at least 20 px inside the map.` };
    }
    if (["priority", "xv", "yv"].some((key) => point[key] !== undefined && point[key] !== map.spawns[i][key])) {
      return { ok: false, error: `Check the priority and velocity of spawn ${i + 1}.` };
    }
    if (["ffa", "red", "blue", "green", "yellow"].some((key) =>
      point[key] !== undefined && typeof point[key] !== "boolean"
    )) {
      return { ok: false, error: `Check the team spawn flags of spawn ${i + 1}.` };
    }
    if (["ffa", "red", "blue", "green", "yellow"].some((key) =>
      point[key] !== undefined && point[key] !== map.spawns[i][key]
    )) {
      return { ok: false, error: `Check the team spawn flags of spawn ${i + 1}.` };
    }
    if (!["ffa", "red", "blue", "green", "yellow"].some((key) => map.spawns[i][key])) {
      return { ok: false, error: `Spawn ${i + 1} needs at least one team enabled.` };
    }
  }
  const ids = new Set();
  const fixtures = new Set();
  for (let i = 0; i < raw.shapes.length; i++) {
    const source = raw.shapes[i];
    const shape = map.shapes[i];
    const error = (message) => ({ ok: false, error: `Shape ${i + 1}: ${message}` });
    if (!source || !shape || shape.type !== source.type ||
        !validPoint(source, -10000, 10000)) {
      return error("check the shape type and coordinates.");
    }
    if (ids.has(shape.id) || Object.hasOwn(Object.prototype, shape.id) ||
        (source.id !== undefined && source.id !== shape.id)) {
      return error("choose a unique ID of 1 to 32 characters.");
    }
    ids.add(shape.id);
    if (source.nativeIndex !== undefined && source.nativeIndex !== shape.nativeIndex) {
      return error("invalid template fixture.");
    }
    if (shape.nativeIndex !== undefined) {
      if (fixtures.has(shape.nativeIndex)) return error("duplicate template fixture.");
      fixtures.add(shape.nativeIndex);
    }
    if (shape.type === "rect" && (!inRange(source.width, 4, 4000) || !inRange(source.height, 4, 4000))) {
      return error("width and height must be 4 to 4000 px.");
    }
    if (shape.type === "circle" && !inRange(source.radius, 4, 2000)) {
      return error("radius must be 4 to 2000 px.");
    }
    if (shape.type === "poly") {
      if (!Array.isArray(source.points) || source.points.length !== shape.points.length ||
          !source.points.every((point) => validPoint(point, -4000, 4000))) {
        return error(`use 3 to ${MAX_VERTICES} vertices within 4000 px of the center.`);
      }
      const winding = convexWinding(shape.points);
      if (!winding) return error("make the polygon convex with distinct, non-collinear vertices.");
      if (winding < 0) shape.points.reverse();
    }
    if (source.moving && (!shape.moving || source.moving.axis !== shape.moving.axis ||
        ["amplitude", "period", "phase"].some((key) =>
          source.moving[key] !== undefined && source.moving[key] !== shape.moving[key]))) {
      return error("check the motion axis, amplitude, period and phase.");
    }
    if (source.sink && (!shape.sink || ["speed", "shrink"].some((key) =>
        source.sink[key] !== undefined && source.sink[key] !== shape.sink[key]))) {
      return error("check the sinking speed and shrink rate.");
    }
    if (source.pivot && !validPoint(source.pivot, -10000, 10000)) {
      return error("check the pivot coordinates.");
    }
    if (source.capZone !== undefined) {
      const zone = source.capZone;
      if (!zone || typeof zone !== "object" || !shape.capZone ||
          (zone.type !== undefined && zone.type !== shape.capZone.type) ||
          (zone.time !== undefined && zone.time !== shape.capZone.time) ||
          (zone.name !== undefined && (typeof zone.name !== "string" || !cleanText(zone.name, "")))) {
        return error("check the capture zone type, duration and name.");
      }
    }
    if (["angle", "friction", "bounce", "density", "angularVelocity", "angularDamping", "linearDamping"]
      .some((key) => source[key] !== undefined && shape[key] !== undefined && source[key] !== shape[key])) {
      return error("check the angle, material and motion settings.");
    }
  }
  if (!map.shapes.some((shape) => !shape.decorative)) {
    return { ok: false, error: "Map needs at least one solid platform or hazard." };
  }
  if (encodeMapCode(map).length > MAX_MAP_CODE_LENGTH) {
    return { ok: false, error: "Map code is too large. Remove some shapes or vertices." };
  }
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
  const { nativeMap, ...map } = normalizeMap(raw);
  return MAP_CODE_PREFIX + utf8ToBase64(JSON.stringify(map));
}

function decodeMapCode(code) {
  const text = typeof code === "string" ? code.trim() : "";
  if (!text) return { ok: false, error: "Map code is empty." };
  if (text.length > MAX_MAP_CODE_LENGTH) return { ok: false, error: "Map code is too large." };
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
  return match ? parseInt(match[1], 16) : 0x89c04d;
}

function mapPpm(map) {
  return map?.nativeMap?.physics?.ppm || 12;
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
  const rawCapZones = Array.isArray(raw.capZones) ? raw.capZones : [];
  const capZoneByFixture = new Map();
  for (const zone of rawCapZones) {
    if (zone && Number.isInteger(zone.i) && !capZoneByFixture.has(zone.i)) {
      capZoneByFixture.set(zone.i, {
        name: zone.n || "Cap Zone",
        type: zone.ty ?? 1,
        time: zone.l ?? 10,
      });
    }
  }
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
      nativeIndex: fixtureIndex,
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
      decorative: Boolean(fixture.np),
      color: colorIntToHex(fixture.f),
      ...(capZoneByFixture.has(fixtureIndex) ? { capZone: { ...capZoneByFixture.get(fixtureIndex) } } : {}),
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

  // bro lists the front body first; the canvas paints from back to front.
  const order = [...(physics.bro || [])].reverse().flatMap((index) => rawBodies[index]?.fx || []);
  shapes.sort((a, b) => order.indexOf(a.nativeIndex) - order.indexOf(b.nativeIndex));

  // The dealer ranks the original spawn slots, including their tie order.
  const rawSpawns = (raw.spawns || []).map((spawn) => ({
      x: rawToDisplayX(finite(spawn.x, 0)),
      y: rawToDisplayY(finite(spawn.y, -50)),
      priority: spawn.priority,
      xv: spawn.xv,
      yv: spawn.yv,
      ffa: spawn.f !== false,
      red: Boolean(spawn.r),
      blue: Boolean(spawn.b),
      green: Boolean(spawn.gr),
      yellow: Boolean(spawn.ye),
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
    gravity: DEFAULT_GRAVITY,
    fly: raw.s.fl,
    highQuality: raw.s.pq === 2,
    noCollision: raw.s.nc,
    spawns: rawSpawns,
    shapes,
    templateId: entry.id,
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
      color: "#89c04d",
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
    "bonk.io map by Chaz. Two spinning platforms, one yellow-green and one tan, with four spawns above each.",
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
      const order = { Overhead: 0, "Duck and Cover": 1, Meridian: 2, Climb: 3, "Bonk Prisons": 4, "Gang Grounds 2.0": 5 };
      return (order[a.name] ?? 9) - (order[b.name] ?? 9);
    }),
  normalizeMap(TWIN_SPIN_MAP),
];

function playerRadius(map) {
  return (map.nativeMap?.physics.ppm || 12) * DISPLAY_SCALE;
}

// The native world always normalizes authored raw coordinates with the
// classic 730x500 centre offset. Custom maps resize the logical arena, so body
// positions are shifted to keep the origin at the centre of the canvas.
function nativeGeometry(map) {
  const width = RAW_WIDTH * map.width / (2 * DISPLAY_CX);
  const height = RAW_HEIGHT * map.height / (2 * DISPLAY_CY);
  return {
    width,
    height,
    cx: width / 2,
    cy: height / 2,
    shiftX: width / 2 - RAW_WIDTH / 2,
    shiftY: height / 2 - RAW_HEIGHT / 2,
  };
}

function nativeShape(shape, c, a) {
  if (shape.type === "rect") {
    return { type: "bx", w: shape.width / DISPLAY_SCALE, h: shape.height / DISPLAY_SCALE, c, a, sk: false };
  }
  if (shape.type === "circle") {
    return { type: "ci", r: shape.radius / DISPLAY_SCALE, c, sk: false };
  }
  return {
    type: "po",
    v: shape.points.map(([x, y]) => [x / DISPLAY_SCALE, y / DISPLAY_SCALE]),
    s: 1, a, c,
  };
}

/**
 * Return a raw authored bonk.io native map. Bundled maps carry their exact
 * decoded record; custom editor maps are converted to native bodies/shapes/
 * fixtures/joints with the same 12 px/m bonk scale.
 */
function toNativeMap(rawMap) {
  const map = normalizeMap(rawMap);
  const template = map.nativeMap?.physics;
  const base = template && DEFAULT_MAPS.find((entry) => entry.id === map.templateId);
  const ppm = template?.ppm || 12;
  const geometry = nativeGeometry(map);
  const rawDisplayX = (x) => (x - map.width / 2) / DISPLAY_SCALE;
  const rawDisplayY = (y) => (y - map.height / 2) / DISPLAY_SCALE;
  const rawShapes = template ? new Array(template.shapes.length).fill(null) : [];
  const rawFixtures = template ? new Array(template.fixtures.length).fill(null) : [];
  const rawBodies = template
    ? template.bodies.map((body) => (body
      ? { ...body, p: [body.p[0] + geometry.shiftX, body.p[1] + geometry.shiftY], fx: [] }
      : null))
    : [];
  const rawJoints = template ? [...(template.joints || [])] : [];
  const bodyGroups = new Map();
  const usedNativeFixtures = new Set();
  const fixtureByShapeId = new Map();

  function getOrCreateBody(shape) {
    const hasDynamic = Boolean(shape.bodyId);
    const key = hasDynamic ? `body:${shape.bodyId}` : `shape:${rawBodies.length}`;
    if (bodyGroups.has(key)) return bodyGroups.get(key);
    const rawX = rawDisplayX(shape.x);
    const rawY = rawDisplayY(shape.y);
    let position = [rawX + geometry.shiftX, rawY + geometry.shiftY];
    let angle = Number(shape.angle) || 0;
    const bodySettings = {
      type: shape.moving || shape.sink ? "k" : "s",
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
      position = [rawDisplayX(pivot.x) + geometry.shiftX, rawDisplayY(pivot.y) + geometry.shiftY];
      angle = 0;
      bodySettings.type = "d";
      bodySettings.ad = clamp(finite(shape.angularDamping, 0), 0, 100);
      bodySettings.ld = clamp(finite(shape.linearDamping, 0), 0, 100);
    }
    const bodyIndex = rawBodies.length;
    rawBodies.push({
      p: position,
      a: angle,
      lv: [0, 0],
      av: hasDynamic ? finite(shape.angularVelocity, 0) : 0,
      cf: { x: 0, y: 0, w: true, ct: 0 },
      fx: [],
      fz: { on: false, x: 0, y: 0, d: true, p: true, a: true, t: 0, cf: 0 },
      s: bodySettings,
    });
    if (hasDynamic && !shape.free) {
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
    bodyGroups.set(key, bodyIndex);
    return bodyIndex;
  }

  // Display order is independent of body order. Keep exact source indices and
  // geometry for surviving template fixtures, preserving bodies, fx order, bro,
  // joints and capZones without a rounded display -> physics round trip.
  map.shapes.forEach((shape) => {
    const canReuse =
      template &&
      shape.nativeIndex !== undefined &&
      !usedNativeFixtures.has(shape.nativeIndex) &&
      template.fixtures[shape.nativeIndex];
    const original = canReuse
      ? base?.shapes.find((entry) => entry.nativeIndex === shape.nativeIndex)
      : null;
    const fixture = original && template.fixtures[shape.nativeIndex];
    const source = fixture && template.shapes[fixture.sh];
    const bodyIndex = original
      ? template.bodies.findIndex((body) => body && body.fx.includes(shape.nativeIndex))
      : getOrCreateBody(shape);
    const body = rawBodies[bodyIndex];
    const sameGeometry = original &&
      ["x", "y", "angle", "type", "width", "height", "radius"].every((key) => shape[key] === original[key]) &&
      JSON.stringify(shape.points) === JSON.stringify(original.points);
    let converted;
    if (sameGeometry) {
      converted = source;
    } else {
      const dx = rawDisplayX(shape.x) - (body.p[0] - geometry.shiftX);
      const dy = rawDisplayY(shape.y) - (body.p[1] - geometry.shiftY);
      const cos = Math.cos(body.a);
      const sin = Math.sin(body.a);
      const local = [dx * cos + dy * sin, dy * cos - dx * sin];
      converted = nativeShape(shape, local, shape.angle - body.a);
      if (source?.sk && converted.type !== "po") converted.sk = true;
    }
    if (original && fixture) {
      const fixtureIndex = shape.nativeIndex;
      const shapeIndex = fixture.sh;
      usedNativeFixtures.add(fixtureIndex);
      fixtureByShapeId.set(shape.id, fixtureIndex);
      rawShapes[shapeIndex] = converted;
      rawFixtures[fixtureIndex] = {
        ...fixture,
        sh: shapeIndex,
        fr: shape.friction === original.friction ? fixture.fr : shape.friction,
        re: shape.bounce === original.bounce ? fixture.re : shape.bounce,
        de: fixture.de,
        f: hexToColorInt(shape.color),
        d: Boolean(shape.death),
        np: Boolean(shape.decorative),
        ng: shape.grapple === false,
      };
    } else {
      const shapeIndex = rawShapes.length;
      const fixtureIndex = rawFixtures.length;
      fixtureByShapeId.set(shape.id, fixtureIndex);
      rawShapes.push(converted);
      rawFixtures.push({
        sh: shapeIndex,
        fr: shape.friction,
        re: shape.bounce,
        de: shape.density ?? null,
        f: hexToColorInt(shape.color),
        d: Boolean(shape.death),
        np: Boolean(shape.decorative),
        ng: shape.grapple === false,
      });
      body.fx.push(fixtureIndex);
    }
  });

  if (template) {
    template.bodies.forEach((origBody, i) => {
      if (!origBody || !rawBodies[i]) return;
      rawBodies[i].fx = [
        ...origBody.fx.filter((fxIndex) => rawFixtures[fxIndex] !== null && rawFixtures[fxIndex] !== undefined),
        ...rawBodies[i].fx,
      ];
    });
  }

  const rawSpawns = map.spawns.map((spawn) => {
    const original = map.nativeMap?.spawns.find((s) =>
      rawToDisplayX(s.x) === spawn.x && rawToDisplayY(s.y) === spawn.y
    );
    return {
      ...original,
      x: original?.x ?? rawDisplayX(spawn.x),
      y: original?.y ?? rawDisplayY(spawn.y),
      xv: spawn.xv,
      yv: spawn.yv,
      priority: spawn.priority,
      f: spawn.ffa !== false,
      r: Boolean(spawn.red),
      b: Boolean(spawn.blue),
      gr: Boolean(spawn.green),
      ye: Boolean(spawn.yellow),
      n: original?.n || "Spawn",
    };
  });

  // Preserve body indices for joints when an author deletes a template shape.
  rawBodies.forEach((body, i) => {
    if (body && !body.fx.length) rawBodies[i] = null;
  });
  let bro;
  if (template) {
    const extraBodies = [];
    for (let i = template.bodies.length; i < rawBodies.length; i++) {
      if (rawBodies[i]) extraBodies.push(i);
    }
    bro = [
      ...extraBodies.reverse(),
      ...(template.bro || []).filter((index) => rawBodies[index]),
    ];
  } else {
    bro = rawBodies.map((_, index) => index).filter((index) => rawBodies[index]).reverse();
  }
  const capZones = [];
  const shapeByFixture = new Map();
  for (const shape of map.shapes) {
    const fixtureIndex = fixtureByShapeId.get(shape.id);
    if (fixtureIndex !== undefined && rawFixtures[fixtureIndex]) {
      shapeByFixture.set(fixtureIndex, shape);
    }
  }
  const addCapZone = (fixtureIndex, shape) => {
    if (!shape?.capZone || !rawFixtures[fixtureIndex]) return;
    if (capZones.some((zone) => zone.i === fixtureIndex)) return;
    capZones.push({
      n: shape.capZone.name || "Cap Zone",
      ty: Math.round(clamp(finite(shape.capZone.type, 1), 1, 5)),
      l: clamp(finite(shape.capZone.time, 10), 0.05, 9999),
      i: fixtureIndex,
    });
  };
  if (template && Array.isArray(map.nativeMap.capZones)) {
    for (const zone of map.nativeMap.capZones) {
      if (!zone || !Number.isInteger(zone.i)) continue;
      const shape = shapeByFixture.get(zone.i);
      if (shape?.capZone) addCapZone(zone.i, shape);
    }
  }
  for (const shape of map.shapes) {
    const fixtureIndex = fixtureByShapeId.get(shape.id);
    if (fixtureIndex !== undefined) addCapZone(fixtureIndex, shape);
  }
  return {
    v: 1,
    s: { re: false, nc: map.noCollision, pq: map.highQuality ? 2 : 1, gd: 25, fl: map.fly },
    physics: {
      ppm,
      shapes: rawShapes,
      fixtures: rawFixtures,
      bodies: rawBodies,
      bro,
      joints: rawJoints.filter((joint) => joint &&
        (joint.ba < 0 || rawBodies[joint.ba]) && (joint.bb < 0 || rawBodies[joint.bb])),
    },
    spawns: rawSpawns,
    capZones,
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
  MAX_MAP_CODE_LENGTH,
  MAX_SHAPES,
  MAX_SPAWNS,
  MAX_VERTICES,
  DEFAULT_GRAVITY,
  isSavedMapId,
  playerRadius,
  mapPpm,
  nativeGeometry,
  BOUNCE_MODES,
  BOUNCE_TEAM_COUNTS,
  TEAM_NAMES,
  TEAM_COLORS,
  normalizeTeams,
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
