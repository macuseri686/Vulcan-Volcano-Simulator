/** Deterministic, out-of-phase surges for individual vents. */
export function ventActivity(index: number, time: number) {
  const phase = index * 2.37
  const surge = 0.5 + 0.5 * Math.sin(time * 1.05 + phase + 0.55 * Math.sin(time * 0.37 + phase))
  const flutter = 0.76 + 0.24 * Math.sin(time * 3.7 + phase * 1.7)
  return Math.max(0.04, Math.min(1, Math.pow(surge, 1.4) * flutter))
}
