import { WORLD_RADIUS } from '../sim/terrainMath'

export const TERRAIN_RINGS = 512
export const TERRAIN_SEGMENTS = 640
export const INNER_RINGS = 144
export const INNER_RADIUS = 1200
export const ORBIT_RINGS = 400
export const ORBIT_RADIUS = 16000

/** Three budgets: crater scarps, flanks/camera orbit, then a coarse horizon.
 * The middle band avoids the old rapid resolution falloff outside the vent. */
export function terrainRingRadius(ring: number) {
  if (ring <= INNER_RINGS) return INNER_RADIUS * (ring / INNER_RINGS) ** 1.4
  if (ring <= ORBIT_RINGS) return INNER_RADIUS + (ORBIT_RADIUS - INNER_RADIUS) *
    ((ring - INNER_RINGS) / (ORBIT_RINGS - INNER_RINGS)) ** 1.08
  return ORBIT_RADIUS + (WORLD_RADIUS - ORBIT_RADIUS) *
    ((ring - ORBIT_RINGS) / (TERRAIN_RINGS - ORBIT_RINGS)) ** 1.6
}

export function terrainRingIndex(radius: number) {
  if (radius <= INNER_RADIUS) return INNER_RINGS * (Math.max(0, radius) / INNER_RADIUS) ** (1 / 1.4)
  if (radius <= ORBIT_RADIUS) return INNER_RINGS + (ORBIT_RINGS - INNER_RINGS) *
    ((radius - INNER_RADIUS) / (ORBIT_RADIUS - INNER_RADIUS)) ** (1 / 1.08)
  return ORBIT_RINGS + (TERRAIN_RINGS - ORBIT_RINGS) *
    ((radius - ORBIT_RADIUS) / (WORLD_RADIUS - ORBIT_RADIUS)) ** (1 / 1.6)
}
