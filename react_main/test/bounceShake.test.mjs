import test from "node:test";
import assert from "node:assert/strict";
import {
  bonkShakeOffset,
  createImpactShake,
  restartImpactShake,
  stepImpactShake,
  SHAKE_IN_SECONDS,
  SHAKE_OUT_SECONDS,
  SHAKE_TOTAL_SECONDS,
} from "../src/pages/Game/components/bounceShake.js";

test("bonk screen shake eases out over 50 ms and returns over 800 ms", () => {
  assert.deepEqual(bonkShakeOffset(10, -5, 0), { x: 0, y: 0, active: true });
  const halfwayIn = bonkShakeOffset(10, 0, SHAKE_IN_SECONDS / 2);
  assert.ok(halfwayIn.x > 5 && halfwayIn.x < 10);
  assert.equal(halfwayIn.active, true);
  assert.deepEqual(bonkShakeOffset(10, 0, SHAKE_IN_SECONDS), { x: 10, y: 0, active: true });
  const quarterOut = bonkShakeOffset(10, 0, SHAKE_IN_SECONDS + SHAKE_OUT_SECONDS * 0.25);
  assert.equal(quarterOut.active, true);
  assert.ok(quarterOut.x !== 0);
  const settled = bonkShakeOffset(10, 0, SHAKE_TOTAL_SECONDS);
  assert.deepEqual(settled, { x: 0, y: 0, active: false });
});

test("resting-contact shake resets a landing instead of running the elastic tail", () => {
  const shake = createImpactShake();
  restartImpactShake(shake, 0, 0.87);
  stepImpactShake(shake, 1 / 30);
  assert.equal(shake.phase, "in");
  assert.ok(Math.abs(shake.y) > 0.7);
  // The next grounded state carries the small support impulse, restarting the
  // tween from the current offset like bonk.io's removeAll + new Tween.
  restartImpactShake(shake, 0, 0.06);
  stepImpactShake(shake, 1 / 30);
  assert.equal(shake.phase, "in");
  assert.ok(Math.abs(shake.y) < 0.15);
  assert.ok(Math.abs(shake.y) > 0.06);
});

test("an isolated bus hit keeps its full-in and elastic-out trajectory", () => {
  const shake = createImpactShake();
  restartImpactShake(shake, 40, 2.86);
  stepImpactShake(shake, SHAKE_IN_SECONDS);
  assert.equal(shake.phase, "out");
  assert.equal(shake.x, 40);
  assert.equal(shake.y, 2.86);
  stepImpactShake(shake, SHAKE_OUT_SECONDS * 0.25);
  assert.equal(shake.active, true);
  assert.ok(shake.x !== 0 && shake.x !== 40);
  // Zero vectors do not restart an active shake.
  restartImpactShake(shake, 0, 0);
  assert.equal(shake.phase, "out");
  stepImpactShake(shake, SHAKE_OUT_SECONDS);
  assert.equal(shake.active, false);
  assert.equal(shake.x, 0);
  assert.equal(shake.y, 0);
});
