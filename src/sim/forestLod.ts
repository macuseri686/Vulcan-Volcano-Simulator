/** Reject cliff edges even when opposite slopes cancel in the mean normal. */
export function treeFooting(y:number, east:number, west:number, north:number, south:number, rift:boolean) {
  const rise=16*(rift ? .44 : .68)
  if (Math.max(Math.abs(east-y),Math.abs(west-y),Math.abs(north-y),Math.abs(south-y))>rise) return false
  return 32/Math.hypot(west-east,32,north-south)>=(rift ? .92 : .84)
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
