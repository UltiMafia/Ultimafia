export const SHAKE_IN_SECONDS = 0.05;
export const SHAKE_OUT_SECONDS = 0.8;
export const SHAKE_TOTAL_SECONDS = SHAKE_IN_SECONDS + SHAKE_OUT_SECONDS;

const cubicOut = (t) => 1 - Math.pow(1 - t, 3);
const elasticOut = (t) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
};

// bonk.io camera shake: 50 ms Cubic.Out out, then 800 ms Elastic.Out back.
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
