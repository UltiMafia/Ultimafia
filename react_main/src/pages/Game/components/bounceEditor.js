import { getShapeTransform, normalizeMap, playerRadius } from "../../../shared/bounceMaps.js";

export const shapeNames = { rect: "Rectangle", circle: "Circle", poly: "Polygon" };
export const clamp = (number, min, max) => Math.max(min, Math.min(max, number));
export const round = (number) => Math.round(number * 100) / 100;

export function blankMap(author) {
  return normalizeMap({
    name: "My Bounce Map",
    author,
    spawns: [
      { x: 420, y: 400, priority: 100, ffa: true, red: true, blue: true, green: true, yellow: true },
      { x: 780, y: 400, priority: 100, ffa: true, red: true, blue: true, green: true, yellow: true },
    ],
    shapes: [{
      id: "floor", type: "rect", x: 600, y: 560,
      width: 760, height: 34, color: "#89c04d", bounce: 0.6,
    }],
  });
}

// History entries hold immutable maps. One drag or text edit is one undo step.
export function editorHistory(state, action) {
  const { map, selection, past, future } = state;
  const current = { map, selection };
  switch (action.type) {
    case "select":
      return { ...state, selection: action.selection, group: null };
    case "finishEdit":
      return { ...state, group: null };
    case "undo":
      if (!past.length) return state;
      return { ...past.at(-1), past: past.slice(0, -1), future: [...future, current] };
    case "redo":
      if (!future.length) return state;
      return { ...future.at(-1), past: [...past, current], future: future.slice(0, -1) };
    case "edit":
      if (map === action.map) return state;
      return {
        map: action.map,
        selection: action.selection === undefined ? selection : action.selection,
        past: action.group && state.group === action.group ? past : [...past.slice(-79), current],
        future: [],
        group: action.group,
      };
    default:
      return state;
  }
}

export function shapeGeometry(type) {
  if (type === "circle") return { type, radius: 60 };
  if (type === "rect") return { type, width: 240, height: 32 };
  return { type, points: [[-80, 60], [0, -70], [80, 60]] };
}

export function addObject(map, type, source) {
  const x = source ? source.x + 40 : Math.round(map.width / 2);
  const y = source ? source.y - 40 : Math.round(map.height * 0.4);
  if (type === "spawn") {
    const index = map.spawns.length;
    const spawn = {
      priority: 100, xv: 0, yv: 0,
      ffa: true, red: true, blue: true, green: true, yellow: true,
      ...source,
      x: clamp(x + (source ? 0 : (index % 2 ? 1 : -1) * Math.floor(index / 2) * 48), 20, map.width - 20),
      y: clamp(y, 20, map.height - 20),
    };
    return { map: { ...map, spawns: [...map.spawns, spawn] }, selection: { kind: "spawn", index } };
  }
  let index = 1;
  while (map.shapes.some((shape) => shape.id === `${type}-${index}` ||
    shape.bodyId === `${type}-${index}`)) index++;
  const id = `${type}-${index}`;
  const shape = {
    ...shapeGeometry(type), color: type === "circle" ? "#e67e22" : "#89c04d",
    angle: 0, bounce: 0.6, friction: 0.5, grapple: true, death: false,
    ...source, id, x, y,
  };
  // A copied fixture must never take over the source body's joints.
  delete shape.nativeIndex;
  if (source?.bodyId) {
    shape.bodyId = id;
    shape.pivot = { x: source.pivot.x + 40, y: source.pivot.y - 40 };
  }
  return { map: { ...map, shapes: [...map.shapes, shape] }, selection: { kind: "shape", id } };
}

export function moveObject(map, selection, patch) {
  if (selection.kind === "spawn") {
    const spawns = map.spawns.slice();
    const updated = { ...spawns[selection.index], ...patch };
    updated.x = clamp(updated.x, 20, map.width - 20);
    updated.y = clamp(updated.y, 20, map.height - 20);
    spawns[selection.index] = updated;
    return { ...map, spawns };
  }
  const shapes = map.shapes.map((shape) => {
    if (shape.id !== selection.id) return shape;
    const next = { ...shape, ...patch };
    if (shape.pivot && next.pivot && !patch.pivot && (patch.x !== undefined || patch.y !== undefined)) {
      next.pivot = { x: shape.pivot.x + next.x - shape.x, y: shape.pivot.y + next.y - shape.y };
    }
    return next;
  });
  return { ...map, shapes };
}

export function motionOf(shape) {
  if (shape.nativeIndex !== undefined) return "template";
  if (shape.bodyId) return shape.free ? "free" : "pivot";
  if (shape.sink) return "sink";
  return shape.moving?.axis || "static";
}

export function motionSettings(shape, type) {
  const patch = {
    nativeIndex: undefined, moving: undefined, sink: undefined, bodyId: undefined,
    free: undefined, pivot: undefined, angularVelocity: undefined, angularDamping: undefined,
    linearDamping: undefined, density: undefined,
  };
  if (type === "pivot" || type === "free") {
    return {
      ...patch, bodyId: shape.id, free: type === "free", pivot: { x: shape.x, y: shape.y },
      angularVelocity: shape.angularVelocity ?? 0, angularDamping: shape.angularDamping ?? 0.25,
      linearDamping: shape.linearDamping ?? 0, density: shape.density ?? 0.3,
    };
  }
  if (type === "sink") patch.sink = { speed: 40, shrink: 0 };
  else if (type !== "static") {
    patch.moving = { axis: type, period: 4, amplitude: type === "rotate" ? Math.PI / 4 : 100, phase: 0 };
  }
  return patch;
}

export function editorHandles(shape) {
  if (shape.type === "poly") return shape.points;
  if (shape.type === "circle") return [[shape.radius, 0]];
  const x = shape.width / 2;
  const y = shape.height / 2;
  return [[-x, -y], [x, -y], [x, y], [-x, y]];
}

function localPoint(shape, point) {
  const pose = getShapeTransform(shape, 0);
  const cos = Math.cos(pose.angle);
  const sin = Math.sin(pose.angle);
  const dx = point.x - pose.x;
  const dy = point.y - pose.y;
  return [dx * cos + dy * sin, dy * cos - dx * sin];
}

function contains(shape, point, padding) {
  const [x, y] = localPoint(shape, point);
  if (shape.type === "rect") {
    return Math.abs(x) <= shape.width / 2 + padding && Math.abs(y) <= shape.height / 2 + padding;
  }
  if (shape.type === "circle") return Math.hypot(x, y) <= shape.radius + padding;
  let inside = false;
  const points = shape.points;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function hitObject(map, selected, point, unit) {
  if (selected) {
    const [x, y] = localPoint(selected, point);
    const handle = editorHandles(selected).findIndex(([hx, hy]) => Math.hypot(hx - x, hy - y) <= 9 * unit);
    if (handle !== -1) return { selection: { kind: "shape", id: selected.id }, handle, object: selected };
  }
  let hit;
  let best = Math.max(playerRadius(map), 10 * unit);
  map.spawns.forEach((spawn, index) => {
    const distance = Math.hypot(spawn.x - point.x, spawn.y - point.y);
    if (distance <= best) {
      best = distance;
      hit = { selection: { kind: "spawn", index }, object: spawn };
    }
  });
  if (hit) return hit;
  for (let i = map.shapes.length - 1; i >= 0; i--) {
    const shape = map.shapes[i];
    if (contains(shape, point, 3 * unit)) {
      return { selection: { kind: "shape", id: shape.id }, object: shape };
    }
  }
  return null;
}

export function dragObject({ map, object, point, handle, selection }, cursor, snap) {
  const quantize = (n) => snap ? Math.round(n / snap) * snap : round(n);
  let patch;
  if (handle === undefined) {
    patch = {
      x: clamp(quantize(object.x + cursor.x - point.x), -10000, 10000),
      y: clamp(quantize(object.y + cursor.y - point.y), -10000, 10000),
    };
  } else {
    const [x, y] = localPoint(object, cursor);
    if (object.type === "circle") patch = { radius: clamp(quantize(Math.hypot(x, y)), 4, 2000) };
    else if (object.type === "rect") {
      patch = { width: clamp(quantize(2 * Math.abs(x)), 4, 4000), height: clamp(quantize(2 * Math.abs(y)), 4, 4000) };
    } else {
      const points = object.points.slice();
      points[handle] = [x, y].map((n) => clamp(quantize(n), -4000, 4000));
      patch = { points };
    }
  }
  return moveObject(map, selection, patch);
}

// Replace one vertex with two points on its adjacent edges. This preserves
// convexity; inserting a midpoint would create a collinear Box2D edge.
export function splitVertex(points, index) {
  const corner = points[index];
  const inset = (other) => corner.map((n, i) => round(0.75 * n + 0.25 * other[i]));
  const next = points.slice();
  next.splice(index, 1, inset(points[(index + points.length - 1) % points.length]),
    inset(points[(index + 1) % points.length]));
  return next;
}
