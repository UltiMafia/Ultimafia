import test from "node:test";
import assert from "node:assert/strict";
import {
  bonkShakeOffset,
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
