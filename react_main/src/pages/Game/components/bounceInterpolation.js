const lerp = (a, b, t) => a + (b - a) * t;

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
