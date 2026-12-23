import test from "node:test";
import assert from "node:assert/strict";
import { interpolateJoints } from "../src/pages/Game/components/bounceInterpolation.js";

test("joint guide lines interpolate between snapped endpoints each render frame", () => {
  const prev = [{ x1: 0, y1: 0, x2: 100, y2: 0 }];
  const next = [{ x1: 0, y1: 0, x2: 100, y2: 40 }];
  assert.deepEqual(interpolateJoints(prev, next, 0), prev);
  const half = interpolateJoints(prev, next, 0.5);
  assert.equal(half[0].x2, 100);
  assert.equal(half[0].y2, 20);
  const quarter = interpolateJoints(prev, next, 0.25);
  assert.equal(quarter[0].y2, 10);
});

test("joint interpolation handles missing snapshots and extra fields", () => {
  const next = [{ x1: 1, y1: 2, x2: 3, y2: 4, id: "arm" }];
  assert.deepEqual(interpolateJoints(undefined, next, 0.5), next);
  assert.deepEqual(interpolateJoints([], next, 0.5), next);
  assert.deepEqual(interpolateJoints(next, undefined, 0.5), []);
});
