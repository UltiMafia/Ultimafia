import test from "node:test";
import assert from "node:assert/strict";
import {
  interpolateArrows,
  interpolateJoints,
  lerpAngle,
} from "../src/pages/Game/components/bounceInterpolation.js";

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

test("arrows interpolate position and rotate across the angle wrap", () => {
  const prev = [{
    id: "a:1", x: 100, y: 200, vx: 300, vy: 0, angle: 3.1,
  }];
  const next = [{
    id: "a:1", x: 110, y: 200, vx: 300, vy: 0, angle: -3.1,
  }];
  const half = interpolateArrows(prev, next, 0.5, 1, 1);
  assert.equal(half[0].x, 105);
  assert.equal(half[0].y, 200);
  // 3.1 -> -3.1 crosses pi, not 0.
  assert.ok(Math.abs(half[0].angle - Math.PI) < 1e-9);
  // A newly seen arrow does not interpolate from an unrelated projectile.
  const fresh = interpolateArrows(prev, [{
    id: "b:2", x: 900, y: 100, vx: -200, vy: 0, angle: 1,
  }], 0.5, 1, 1);
  assert.equal(fresh[0].x, 900);
  assert.equal(fresh[0].angle, 1);
  // Bounded extrapolation only applies past the newest sample.
  const ahead = interpolateArrows(prev, next, 1, 1.05, 1);
  assert.equal(ahead[0].x, 110 + 300 * 0.05);
  assert.ok(Math.abs(lerpAngle(3.1, -3.1, 0.5) - Math.PI) < 1e-9);
});
