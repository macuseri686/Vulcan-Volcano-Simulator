/** Shape-preserving cubic interpolation between two nonuniform keyframes. */
export function monotoneHermite(
  a: number, b: number, before: number, after: number, interval: number, t: number,
) {
  const slope = (b - a) / interval
  const m0 = before * slope <= 0 ? 0 : 2 * before * slope / (before + slope) * interval
  const m1 = slope * after <= 0 ? 0 : 2 * slope * after / (slope + after) * interval
  const t2 = t * t
  const t3 = t2 * t
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * m0 +
    (-2 * t3 + 3 * t2) * b + (t3 - t2) * m1
}
