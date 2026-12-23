import test from "node:test";
import assert from "node:assert/strict";
import {
  addObject, blankMap, dragObject, editorHistory, hitObject, motionSettings,
  motionOf, moveObject, splitVertex,
} from "../src/pages/Game/components/bounceEditor.js";
import {
  DEFAULT_MAPS, validateMap, decodeMapCode, encodeMapCode, getShapeTransform, toNativeMap,
} from "../src/shared/bounceMaps.js";

test("undo groups a drag, restores the selection and discards obsolete redo steps", () => {
  const map = blankMap("Someone");
  const origin = { ...hitObject(map, null, map.shapes[0], 1), map, point: map.shapes[0] };
  let state = { map, selection: origin.selection, past: [], future: [] };
  for (const dx of [4, 13, 19, 28]) {
    const next = dragObject(origin, { x: origin.point.x + dx, y: origin.point.y }, 10);
    state = editorHistory(state, { type: "edit", map: next, group: origin });
  }
  assert.equal(map.shapes[0].x, 600);
  assert.equal(state.map.shapes[0].x, 630);
  assert.equal(state.past.length, 1);
  const undo = editorHistory(state, { type: "undo" });
  assert.equal(undo.map, map);
  assert.deepEqual(undo.selection, { kind: "shape", id: "floor" });
  assert.equal(editorHistory(undo, { type: "redo" }).map, state.map);
  const edit = editorHistory(undo, { type: "edit", ...addObject(map, "circle") });
  assert.equal(edit.future.length, 0);
  assert.equal(edit.selection.id, "circle-1");
});

test("hit testing follows drawn order, motion, rotation and the selected resize handles", () => {
  const { map } = addObject(blankMap(), "rect");
  const shape = map.shapes[1];
  Object.assign(shape, { angle: Math.PI / 2, ...motionSettings(shape, "x") });
  shape.moving.phase = Math.PI / 2;
  const pose = getShapeTransform(shape, 0);
  const center = { x: pose.x, y: pose.y };
  assert.equal(hitObject(map, null, center, 1).object, shape);
  assert.equal(hitObject(map, null, shape, 1), null);
  const point = { x: pose.x - 16, y: pose.y + 120 };
  const origin = hitObject(map, shape, point, 1);
  assert.equal(origin.handle, 2);
  const next = dragObject({ ...origin, map, point }, { x: pose.x - 30, y: pose.y + 140 }, 10);
  assert.equal(next.shapes[1].width, 280);
  assert.equal(next.shapes[1].height, 60);
  const duplicate = addObject(map, "rect", shape);
  assert.equal(hitObject(duplicate.map, null, { x: pose.x + 40, y: pose.y }, 1).selection.id,
    duplicate.selection.id);
  const spawn = moveObject(map, { kind: "spawn", index: 1 }, center);
  assert.deepEqual(hitObject(spawn, null, center, 1).selection, { kind: "spawn", index: 1 });
  assert.equal(moveObject(spawn, { kind: "spawn", index: 1 }, { y: -10 }).spawns[1].y, 20);
});

test("splitting a corner preserves convexity, dragging onto another corner blocks simulation", () => {
  const { map, selection } = addObject(blankMap(), "poly");
  const original = map.shapes[1].points;
  const points = splitVertex(original, 1);
  assert.equal(original.length, 3);
  assert.equal(points.length, 4);
  assert.equal(validateMap(moveObject(map, selection, { points })).ok, true);
  const shape = map.shapes[1];
  const point = { x: shape.x, y: shape.y - 70 };
  const origin = hitObject(map, shape, point, 1);
  const invalid = dragObject({ ...origin, map, point }, { x: shape.x + 80, y: shape.y + 60 }, 0);
  assert.match(validateMap(invalid).error, /convex/);
  assert.equal(validateMap(map).ok, true);
});

test("copies do not inherit an existing joint and moving a pinned object also moves its pivot", () => {
  const classic = DEFAULT_MAPS[0];
  const copy = addObject(classic, "rect", classic.shapes[0]);
  const next = moveObject(copy.map, copy.selection, { x: 550, y: 220 });
  assert.deepEqual(next.shapes[1].pivot, { x: 550, y: 220 });
  assert.deepEqual(next.shapes[0].pivot, { x: 597, y: 491 });
  assert.equal(toNativeMap(next).physics.joints.length, 2);
  const template = DEFAULT_MAPS.find(m => m.name === "Battle for the Swing");
  const duplicate = addObject(template, "rect", template.shapes[0]);
  const detached = duplicate.map.shapes.at(-1);
  assert.equal(motionOf(detached), "static");
  const encoded = decodeMapCode(encodeMapCode(duplicate.map));
  assert.equal(encoded.ok, true);
  assert.equal(toNativeMap(encoded.map).physics.joints.length, 1);
  for (const type of ["pivot", "free", "static", "x", "y", "rotate", "sink"]) {
    const edited = moveObject(duplicate.map, duplicate.selection, motionSettings(detached, type));
    const result = validateMap(edited);
    assert.equal(result.ok, true, result.error);
    assert.equal(motionOf(result.map.shapes.at(-1)), type);
    assert.equal(toNativeMap(result.map).physics.joints.length, type === "pivot" ? 2 : 1);
  }
});

test("team spawn flags and capture zones survive map codes and native conversion", () => {
  let { map, selection } = addObject(blankMap("Someone"), "spawn");
  map = moveObject(map, selection, {
    ffa: false, red: true, blue: false, green: false, yellow: false,
  });
  const floor = map.shapes[0];
  map = moveObject(map, { kind: "shape", id: floor.id }, {
    capZone: { name: "Jail", type: 1, time: 5 },
  });
  assert.equal(validateMap(map).ok, true);
  const decoded = decodeMapCode(encodeMapCode(map));
  assert.equal(decoded.ok, true);
  const spawn = decoded.map.spawns[2];
  assert.deepEqual(
    { ffa: spawn.ffa, red: spawn.red, blue: spawn.blue, green: spawn.green, yellow: spawn.yellow },
    { ffa: false, red: true, blue: false, green: false, yellow: false }
  );
  assert.deepEqual(decoded.map.shapes[0].capZone, { name: "Jail", type: 1, time: 5 });
  const raw = toNativeMap(decoded.map);
  assert.deepEqual(raw.capZones, [{ n: "Jail", ty: 1, l: 5, i: 0 }]);
  assert.deepEqual(
    {
      f: raw.spawns[2].f, r: raw.spawns[2].r, b: raw.spawns[2].b,
      gr: raw.spawns[2].gr, ye: raw.spawns[2].ye,
    },
    { f: false, r: true, b: false, gr: false, ye: false }
  );
});
