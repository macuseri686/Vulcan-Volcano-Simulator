import { smoothstep } from '../lib/noise'

/** The extra early rock treatment starts at the vent and advances with growth.
 * Beyond the vent, elevation change is still required: the footprint must not
 * clear undisturbed forest simply because it has expanded past it. */
export function formationRockCover(progress: number, displacement: number, distance = 0,
  boundaryScale = 1, valleyRefuge = 0) {
  const radius = (.04 + .58 * smoothstep(0, .92, progress)) * boundaryScale
  const footprint = 1 - smoothstep(radius * .7, radius, distance)
  const disturbed = smoothstep(.02, .16, progress) * smoothstep(5, 45, Math.abs(displacement)) *
    (1 - valleyRefuge)
  // Excavation can leave a floor almost at its original elevation. It is
  // nevertheless the active vent, not an island of surviving turf.
  const vent = (1 - smoothstep(Math.min(radius * .2, .018), Math.min(radius * .45, .04), distance)) *
    smoothstep(0, .025, progress)
  return Math.max(disturbed, vent) * footprint
}
