export const SHAKE_IN_SECONDS = 0.05;
export const SHAKE_OUT_SECONDS = 0.8;
export const SHAKE_TOTAL_SECONDS = SHAKE_IN_SECONDS + SHAKE_OUT_SECONDS;

export const cubicOut = (t) => 1 - Math.pow(1 - t, 3);
export const elasticOut = (t) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
};

// bonk.io camera shake: 50 ms Cubic.Out in, then 800 ms Elastic.Out back.
export function bonkShakeOffset(x, y, age) {
  if (!Number.isFinite(age) || age < 0 || age >= SHAKE_TOTAL_SECONDS) {
    return { x: 0, y: 0, active: false };
  }
  if (age < SHAKE_IN_SECONDS) {
    const progress = cubicOut(age / SHAKE_IN_SECONDS);
    return { x: x * progress || 0, y: y * progress || 0, active: true };
  }
  const progress = (age - SHAKE_IN_SECONDS) / SHAKE_OUT_SECONDS;
  const remaining = 1 - elasticOut(progress);
  return { x: x * remaining || 0, y: y * remaining || 0, active: true };
}

export function createImpactShake() {
  return {
    x: 0,
    y: 0,
    active: false,
    phase: null,
    elapsed: 0,
    duration: 0,
    fromX: 0,
    fromY: 0,
    toX: 0,
    toY: 0,
  };
}

// bonk.io removes the current shake tween and starts a new 50 ms Cubic.Out
// tween from the current offset whenever a state has a non-zero shk vector.
// Continuous resting contacts therefore reset a landing shake to their tiny
// support impulse instead of leaving the 800 ms elastic tail running.
export function restartImpactShake(state, x, y) {
  if (!state || !Number.isFinite(x) || !Number.isFinite(y)) return;
  if (x === 0 && y === 0) return;
  state.fromX = state.x;
  state.fromY = state.y;
  state.toX = x;
  state.toY = y;
  state.elapsed = 0;
  state.duration = SHAKE_IN_SECONDS;
  state.phase = "in";
  state.active = true;
}

export function stepImpactShake(state, rawDt) {
  if (!state || !state.active) return;
  const dt = Math.max(0, rawDt);
  let remaining = dt;
  while (remaining > 0 && state.active) {
    const left = Math.max(0, state.duration - state.elapsed);
    const slice = Math.min(remaining, left);
    state.elapsed += slice;
    remaining -= slice;
    const progress = state.duration > 0
      ? Math.min(1, state.elapsed / state.duration)
      : 1;
    if (state.phase === "in") {
      const eased = cubicOut(progress);
      state.x = state.fromX + (state.toX - state.fromX) * eased;
      state.y = state.fromY + (state.toY - state.fromY) * eased;
      if (progress >= 1) {
        state.x = state.toX;
        state.y = state.toY;
        state.phase = "out";
        state.elapsed = 0;
        state.duration = SHAKE_OUT_SECONDS;
        state.fromX = state.x;
        state.fromY = state.y;
        state.toX = 0;
        state.toY = 0;
      }
    } else {
      const eased = elasticOut(progress);
      state.x = state.fromX * (1 - eased);
      state.y = state.fromY * (1 - eased);
      if (progress >= 1) {
        state.x = 0;
        state.y = 0;
        state.active = false;
        state.phase = null;
      }
    }
  }
}
