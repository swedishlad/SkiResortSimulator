export interface Vec2 {
  x: number;
  z: number;
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Closest point on segment ab to p: distance and fraction along it. */
export function segmentDistance(p: Vec2, a: Vec2, b: Vec2): { d: number; t: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / len2, 0, 1);
  return { d: Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t)), t };
}

/** Centripetal Catmull-Rom through the control points, resampled at an even spacing. */
export function smoothPath(points: readonly Vec2[], spacing: number): Vec2[] {
  if (points.length < 2) return points.slice();
  const dense: Vec2[] = [];
  const at = (i: number): Vec2 => {
    if (i < 0) {
      const a = points[0];
      const b = points[1];
      return { x: 2 * a.x - b.x, z: 2 * a.z - b.z };
    }
    if (i >= points.length) {
      const a = points[points.length - 1];
      const b = points[points.length - 2];
      return { x: 2 * a.x - b.x, z: 2 * a.z - b.z };
    }
    return points[i];
  };
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const t0 = 0;
    const t1 = t0 + Math.max(0.001, Math.sqrt(dist(p0, p1)));
    const t2 = t1 + Math.max(0.001, Math.sqrt(dist(p1, p2)));
    const t3 = t2 + Math.max(0.001, Math.sqrt(dist(p2, p3)));
    const steps = Math.max(2, Math.ceil(dist(p1, p2) / 2));
    for (let k = 0; k < steps; k++) {
      const t = lerp(t1, t2, k / steps);
      const mix = (a: Vec2, b: Vec2, ta: number, tb: number): Vec2 => {
        const w = (t - ta) / (tb - ta);
        return { x: a.x + (b.x - a.x) * w, z: a.z + (b.z - a.z) * w };
      };
      const a1 = mix(p0, p1, t0, t1);
      const a2 = mix(p1, p2, t1, t2);
      const a3 = mix(p2, p3, t2, t3);
      const b1 = mix(a1, a2, t0, t2);
      const b2 = mix(a2, a3, t1, t3);
      dense.push(mix(b1, b2, t1, t2));
    }
  }
  dense.push({ ...points[points.length - 1] });

  const out: Vec2[] = [{ ...dense[0] }];
  let carry = 0;
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1];
    const b = dense[i];
    const d = dist(a, b);
    let pos = spacing - carry;
    while (pos <= d && d > 0) {
      out.push({ x: lerp(a.x, b.x, pos / d), z: lerp(a.z, b.z, pos / d) });
      pos += spacing;
    }
    carry = (carry + d) % spacing;
  }
  const last = dense[dense.length - 1];
  if (dist(out[out.length - 1], last) > spacing * 0.35 || out.length < 2) out.push({ ...last });
  else out[out.length - 1] = { ...last };
  return out;
}

export function nearestOnPath(
  p: Vec2,
  path: readonly { x: number; z: number; s: number }[],
): { d: number; s: number } {
  let best = Infinity;
  let s = 0;
  for (let i = 1; i < path.length; i++) {
    const hit = segmentDistance(p, path[i - 1], path[i]);
    if (hit.d < best) {
      best = hit.d;
      s = lerp(path[i - 1].s, path[i].s, hit.t);
    }
  }
  return { d: best, s };
}
