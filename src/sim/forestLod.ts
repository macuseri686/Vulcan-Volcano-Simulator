/** Use the baked stand representation beyond the detailed-tree range. */
export function useFarForest(distanceSquared: number) {
  return distanceSquared > 6000 * 6000
}

/**
 * Far cards grow slightly with viewing distance so woodland keeps a readable
 * silhouette at survey scale. The ramp starts exactly at the near/far switch.
 */
export const FAR_TREE_SCALE = { start: 6000, end: 14000, gain: 0.85 } as const

export function farTreeScale(distance: number) {
  const span = FAR_TREE_SCALE.end - FAR_TREE_SCALE.start
  const t = Math.min(1, Math.max(0, (distance - FAR_TREE_SCALE.start) / span))
  return 1 + t * t * (3 - 2 * t) * FAR_TREE_SCALE.gain
}
