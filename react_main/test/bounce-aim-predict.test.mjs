import test from "node:test";
import assert from "node:assert/strict";
import {
  BounceAimPredictor,
  applyPredictedSelf,
} from "../src/pages/Game/components/bounceAimPredict.js";

const DT = 1 / 30;

function snap({
  round = 1,
  mode = "Arrows",
  phase = "playing",
  alive = true,
  aimDegrees = 270,
  charge = 0,
  energy = 1000,
  id = "self",
} = {}) {
  const rad = (aimDegrees * Math.PI) / 180;
  return {
    round,
    mode,
    phase,
    players: [
      {
        id,
        alive,
        aimDegrees,
        aim: { x: Math.cos(rad), y: Math.sin(rad) },
        charge,
        energy,
      },
      {
        id: "other",
        alive: true,
        aimDegrees: 90,
        aim: { x: 0, y: 1 },
        charge: 0,
        energy: 1000,
      },
    ],
  };
}

test("aim rotates continuously at 150 deg/s across any refresh rate with zero jumps", () => {
  const pred = new BounceAimPredictor();
  pred.reconcile(snap({ aimDegrees: 5 }), "self", 0);

  pred.setInput({ left: true, right: false, special: true }, 0);
  // 120 Hz step (8.333 ms) moves smoothly by 1.25 deg.
  let s = pred.sample(1 / 120);
  assert.ok(Math.abs(s.angleDeg - 3.75) < 0.001);

  // 60 Hz step (16.667 ms total) moves smoothly to 2.5 deg.
  s = pred.sample(1 / 60);
  assert.ok(Math.abs(s.angleDeg - 2.5) < 0.001);

  // Full 30 Hz tick (33.333 ms) lands on exact 0 deg and charge 0.01.
  s = pred.sample(DT);
  assert.ok(Math.abs(s.angleDeg - 0) < 0.001);
  assert.ok(Math.abs(s.charge - 0.01) < 0.0001);

  // Wrap past 0 -> 355.
  s = pred.sample(2 * DT);
  assert.ok(Math.abs(s.angleDeg - 355) < 0.001);

  // Simultaneous left + right holds exact angle.
  const holdAngle = s.angleDeg;
  pred.setInput({ left: true, right: true, special: true }, 2 * DT);
  s = pred.sample(3 * DT);
  assert.equal(s.angleDeg, holdAngle);
});

test("mid-frame release freezes exact angle with zero snap and sends fireAngle", () => {
  const pred = new BounceAimPredictor();
  pred.reconcile(snap({ aimDegrees: 270, energy: 1000 }), "self", 0);

  pred.setInput({ left: false, right: true, special: true }, 0);
  // Rotate for 0.143s -> 270 + 150 * 0.143 = 291.45 deg (split across 0.05 max-dt steps).
  for (let i = 1; i <= 10; i++) pred.sample((i / 10) * 0.143);
  const beforeRelease = pred.sample(0.143).angleDeg;
  assert.ok(Math.abs(beforeRelease - 291.45) < 0.01);

  // Release direction first: angle stays frozen to the exact fraction of a degree.
  pred.setInput({ left: false, right: false, special: true }, 0.143);
  assert.equal(pred.sample(0.2).angleDeg, beforeRelease);

  // Release draw: fires exact frozen angle, drops charge to 0, starts 2.1s cooldown.
  const { fireAngle, sendAim } = pred.setInput(
    { left: false, right: false, special: false },
    0.2
  );
  assert.equal(sendAim, true);
  assert.equal(fireAngle, beforeRelease);
  const afterFire = pred.sample(0.2);
  assert.equal(afterFire.charge, 0);
  assert.equal(afterFire.energy, 500);
  assert.equal(afterFire.cooldown, 63 / 30);

  // Recharges smoothly at 240/s; does not draw while on cooldown.
  pred.setInput({ left: false, right: true, special: true }, 0.2);
  const recharging = pred.sample(0.22);
  assert.ok(recharging.energy > 500 && recharging.energy < 1000);
  assert.equal(recharging.charge, 0);
  assert.equal(recharging.angleDeg, beforeRelease);
});

test("server snapshots never overwrite or jump aim mid-round; resets only on round/death/mode change", () => {
  const pred = new BounceAimPredictor();
  pred.reconcile(snap({ aimDegrees: 270, energy: 1000 }), "self", 0);
  pred.setInput({ left: false, right: true, special: true }, 0);
  pred.sample(0.04);
  pred.sample(0.08);
  const clientAngle = pred.angleDeg;
  assert.ok(clientAngle > 280);

  // Even a wildly different delayed server snapshot must NEVER jump mid-round.
  pred.reconcile(snap({ aimDegrees: 100, charge: 0.5, energy: 500 }), "self", 0.08);
  assert.equal(pred.angleDeg, clientAngle);
  assert.ok(pred.charge > 0);
  assert.equal(pred.energy, 1000);

  // applyPredictedSelf updates only self, leaving other players untouched.
  const base = snap({ aimDegrees: 270, energy: 1000 });
  const patched = applyPredictedSelf(base, "self", pred.sample(0.08));
  assert.notEqual(patched.players[0].aim.x, base.players[0].aim.x);
  assert.equal(patched.players[1], base.players[1]);

  // Intermission keeps winner's aim active without overwriting angleDeg.
  pred.reconcile(snap({ round: 1, phase: "intermission", aimDegrees: 100, energy: 1000 }), "self", 0.09);
  assert.equal(pred.angleDeg, clientAngle);
  assert.ok(pred.sample(0.095));

  // Countdown resets cleanly to spawn aim and disables aiming until playing.
  pred.reconcile(snap({ round: 2, phase: "countdown", aimDegrees: 270, energy: 750 }), "self", 0.1);
  assert.equal(pred.sample(0.11), null);

  // Round 2 playing hard resets.
  pred.reconcile(snap({ round: 2, phase: "playing", aimDegrees: 270, energy: 750 }), "self", 0.12);
  assert.equal(pred.angleDeg, 270);
  assert.equal(pred.energy, 750);

  // Death or Classic mode disables prediction.
  pred.reconcile(snap({ round: 2, alive: false }), "self", 0.12);
  assert.equal(pred.sample(0.14), null);
  pred.reconcile(snap({ mode: "Classic" }), "self", 0.15);
  assert.equal(pred.sample(0.17), null);
});
test("readiness crossing starts the draw without losing the rest of the frame", () => {
  const pred = new BounceAimPredictor();
  pred.reconcile(snap({ aimDegrees: 270, energy: 990 }), "self", 0);
  pred.setInput({ left: false, right: false, special: true }, 0);
  // 10 energy at 240/s takes 41.667 ms; 40 ms is still recharging.
  let s = pred.sample(0.04);
  assert.ok(Math.abs(s.energy - 999.6) < 1e-6);
  assert.equal(s.charge, 0);
  // The remaining 8.333 ms of this frame draws at 0.3 charge/s.
  s = pred.sample(0.05);
  assert.equal(s.energy, 1000);
  assert.ok(Math.abs(s.charge - 0.0025) < 1e-6);
});
