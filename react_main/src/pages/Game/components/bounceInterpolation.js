const MAX_EXTRAPOLATION = 0.05;
const lerp = (a, b, t) => a + (b - a) * t;

export const lerpAngle = (a, b, t) =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

// Interpolate projectile positions and shortest-path rotation each render
// frame, matching bonk.io's vector interpolation of arrow angles.
export function interpolateArrows(prev, next, alpha, renderT = 0, nextT = 0) {
  const dt = Math.min(MAX_EXTRAPOLATION, Math.max(0, renderT - nextT));
  const previous = Array.isArray(prev) ? prev : [];
  const previousById = new Map(previous.map((arrow) => [arrow.id, arrow]));
  return (Array.isArray(next) ? next : []).map((arrow) => {
    const a = previousById.get(arrow.id) || arrow;
    return {
      ...arrow,
      x: lerp(a.x, arrow.x, alpha) + arrow.vx * dt,
      y: lerp(a.y, arrow.y, alpha) + arrow.vy * dt,
      angle: lerpAngle(a.angle, arrow.angle, alpha),
    };
  });
}

// Interpolate joint guide lines with the same frame fraction as shapes.
export function interpolateJoints(prev, next, alpha) {
  const previous = Array.isArray(prev) ? prev : [];
  return (Array.isArray(next) ? next : []).map((joint, index) => {
    const a = previous[index];
    if (!a) return joint;
    return {
      ...joint,
      x1: lerp(a.x1, joint.x1, alpha),
      y1: lerp(a.y1, joint.y1, alpha),
      x2: lerp(a.x2, joint.x2, alpha),
      y2: lerp(a.y2, joint.y2, alpha),
    };
  });
}
