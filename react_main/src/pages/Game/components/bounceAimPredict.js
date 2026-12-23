const NATIVE_TPS = 30;
const ARROW_FIRE_ENERGY = 500;
const ARROW_ENERGY_RECHARGE = 8;
const AIM_DEG_PER_SEC = 5 * NATIVE_TPS; // 150 deg/s (matches bonk.io's 5 deg per 30 Hz tick)
const CHARGE_PER_SEC = NATIVE_TPS / 100; // 100 ticks to full charge (3.33s)
const ENERGY_PER_SEC = ARROW_ENERGY_RECHARGE * NATIVE_TPS; // 240/s (63 ticks = 2.1s cooldown)
const MAX_FRAME_DT = 0.05;

export function isArrowMode(mode) {
  return mode === "Arrows" || mode === "Death Arrows";
}

function wrapDegrees(value) {
  let out = value % 360;
  if (out < 0) out += 360;
  return out;
}

function playerDegrees(player) {
  if (Number.isFinite(player?.aimDegrees)) {
    return wrapDegrees(player.aimDegrees);
  }
  const aim = player?.aim;
  if (aim && Number.isFinite(aim.x) && Number.isFinite(aim.y)) {
    return wrapDegrees((Math.atan2(aim.y, aim.x) * 180) / Math.PI);
  }
  return 270;
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

/**
 * Pure client-side continuous aim, draw charge and cooldown state for the
 * local player's bow. Runs at full display refresh rate (60/120/144+ FPS) and
 * is NEVER overwritten mid-round by server snapshots, so aiming cannot jump,
 * stutter or rubber-band. The client sends its exact angle to the server on
 * draw/release (and while turning) so arrows always fire where you aimed.
 */
export class BounceAimPredictor {
  constructor() {
    this.reset();
  }

  reset() {
    this.initialized = false;
    this.round = null;
    this.mode = null;
    this.phase = null;
    this.alive = false;
    this.angleDeg = 270;
    this.charge = 0;
    this.energy = 1000;
    this.lastTime = null;
    this.input = { left: false, right: false, special: false };
    this.lastSentAimAt = -Infinity;
    this.lastSentAngle = null;
  }

  advance(nowSec) {
    if (
      !this.initialized ||
      !this.alive ||
      (this.phase !== "playing" && this.phase !== "intermission") ||
      !isArrowMode(this.mode)
    ) {
      return;
    }
    if (this.lastTime === null) {
      this.lastTime = nowSec;
      return;
    }
    const dt = Math.min(MAX_FRAME_DT, Math.max(0, nowSec - this.lastTime));
    this.lastTime = nowSec;
    if (dt === 0) return;

    if (this.input.special) {
      let remaining = dt;
      if (this.energy < 1000) {
        const readyIn = (1000 - this.energy) / ENERGY_PER_SEC;
        if (remaining <= readyIn) {
          this.energy = Math.min(1000, this.energy + remaining * ENERGY_PER_SEC);
          return;
        }
        this.energy = 1000;
        remaining -= readyIn;
      }
      if (this.charge < 1) {
        this.charge = Math.min(1, this.charge + remaining * CHARGE_PER_SEC);
      }
      if (this.input.left !== this.input.right) {
        const dir = this.input.right ? 1 : -1;
        this.angleDeg = wrapDegrees(this.angleDeg + dir * AIM_DEG_PER_SEC * remaining);
      }
    } else if (this.energy < 1000) {
      this.energy = Math.min(1000, this.energy + dt * ENERGY_PER_SEC);
    }
  }

  setInput(raw, nowSec) {
    this.advance(nowSec);
    const next = {
      left: raw?.left === true,
      right: raw?.right === true,
      special: raw?.special === true,
    };
    const wasSpecial = this.input.special;
    this.input = next;

    const live = this.phase === "playing" || this.phase === "intermission";
    if (
      this.initialized &&
      this.alive &&
      live &&
      isArrowMode(this.mode) &&
      wasSpecial &&
      !next.special &&
      this.charge > 0
    ) {
      const fireAngle = this.angleDeg;
      this.charge = 0;
      this.energy = ARROW_FIRE_ENERGY;
      return { fireAngle, sendAim: true };
    }
    return {
      fireAngle: null,
      sendAim:
        this.initialized &&
        this.alive &&
        live &&
        isArrowMode(this.mode) &&
        next.special &&
        (!wasSpecial || this.lastSentAngle !== this.angleDeg),
    };
  }

  shouldSyncAim(nowSec) {
    const live = this.phase === "playing" || this.phase === "intermission";
    if (
      !this.initialized ||
      !this.alive ||
      !live ||
      !isArrowMode(this.mode) ||
      !this.input.special
    ) {
      return false;
    }
    if (nowSec - this.lastSentAimAt < 1 / NATIVE_TPS) return false;
    return this.lastSentAngle !== this.angleDeg;
  }

  markAimSent(nowSec) {
    this.lastSentAimAt = nowSec;
    this.lastSentAngle = this.angleDeg;
  }

  reconcile(snapshot, selfId, nowSec) {
    if (!snapshot || !selfId || !isArrowMode(snapshot.mode)) {
      this.reset();
      return;
    }
    const selfPlayer = Array.isArray(snapshot.players)
      ? snapshot.players.find((p) => p.id === selfId)
      : null;
    if (!selfPlayer) {
      this.reset();
      return;
    }

    const snapshotLive =
      snapshot.phase === "playing" || snapshot.phase === "intermission";
    const bothLive =
      (this.phase === "playing" || this.phase === "intermission") &&
      snapshotLive;
    const hardReset =
      !this.initialized ||
      this.round !== snapshot.round ||
      this.mode !== snapshot.mode ||
      !selfPlayer.alive ||
      !snapshotLive ||
      !bothLive;

    if (hardReset) {
      this.initialized = true;
      this.round = snapshot.round;
      this.mode = snapshot.mode;
      this.phase = snapshot.phase;
      this.alive = Boolean(selfPlayer.alive);
      this.angleDeg = playerDegrees(selfPlayer);
      this.charge = clamp01(selfPlayer.charge || 0);
      this.energy = Number.isFinite(selfPlayer.energy)
        ? selfPlayer.energy
        : 1000;
      this.lastTime = nowSec;
      this.lastSentAngle = this.angleDeg;
      this.lastSentAimAt = nowSec;
      return;
    }
    this.phase = snapshot.phase;
    // Mid-round (including winner celebration): client owns aim angle, charge
    // and cooldown completely. Never overwrite angleDeg from delayed snapshots.
  }

  sample(nowSec) {
    if (
      !this.initialized ||
      !this.alive ||
      (this.phase !== "playing" && this.phase !== "intermission") ||
      !isArrowMode(this.mode)
    ) {
      return null;
    }
    this.advance(nowSec);
    const rad = (this.angleDeg * Math.PI) / 180;
    const cooldown =
      Math.ceil(Math.max(0, 1000 - this.energy) / ARROW_ENERGY_RECHARGE) /
      NATIVE_TPS;
    return {
      angleDeg: this.angleDeg,
      aim: { x: Math.cos(rad), y: Math.sin(rad) },
      charge: this.charge,
      energy: this.energy,
      cooldown,
    };
  }
}

export function applyPredictedSelf(snapshot, selfId, predicted) {
  if (!snapshot || !selfId || !predicted || !Array.isArray(snapshot.players)) {
    return snapshot;
  }
  let changed = false;
  const players = snapshot.players.map((player) => {
    if (player.id !== selfId || !player.alive) return player;
    changed = true;
    return {
      ...player,
      aim: predicted.aim,
      charge: predicted.charge,
      energy: predicted.energy,
      cooldown: predicted.cooldown,
      special: predicted.charge > 0 || Boolean(player.grapple),
    };
  });
  return changed ? { ...snapshot, players } : snapshot;
}
