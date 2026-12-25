const SHAKE_IN_MS = 50;
const SHAKE_OUT_MS = 800;

export function createImpactShake() {
  return {
    x: 0, y: 0, active: false,
    fromX: 0, fromY: 0, toX: 0, toY: 0,
    start: 0, returning: false,
  };
}

// The live renderer starts a new tween BEFORE updating the group on every
// draw, even if two draws use the same physics state. A replacement starts
// at the last displayed offset and gets no time from the preceding frame.
export function renderImpactShake(state, impulse, now) {
  const { x, y } = impulse || {};
  if (Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0)) {
    state.fromX = state.x;
    state.fromY = state.y;
    state.toX = x;
    state.toY = y;
    state.start = now;
    state.returning = false;
    state.active = true;
    return;
  }
  if (!state.active) return;

  const elapsed = Math.max(0, now - state.start);
  if (!state.returning) {
    const t = Math.min(1, elapsed / SHAKE_IN_MS);
    const progress = 1 - (1 - t) ** 3;
    state.x = state.fromX + (state.toX - state.fromX) * progress;
    state.y = state.fromY + (state.toY - state.fromY) * progress;
    if (t === 1) {
      // Tween.js starts the return in the completion callback on this draw.
      state.start = now;
      state.returning = true;
    }
    return;
  }

  const t = elapsed / SHAKE_OUT_MS;
  // Remaining displacement for Tween.js Elastic.Out.
  const remaining = t >= 1 ? 0 : 2 ** (-10 * t) * Math.cos(5 * Math.PI * t);
  state.x = state.toX * remaining;
  state.y = state.toY * remaining;
  state.active = t < 1;
}
