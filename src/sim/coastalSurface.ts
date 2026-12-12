import { smoothstep } from '../lib/noise'

export const COAST_BAND = 18
export const COAST_RADIUS = 26000

/** Blend the detailed survey into the original mesh away from the waterline.
 * Shared by visible coast patches and collision/foam sampling.
 */
export function coastalSurfaceHeight(coarse: number, detailed: number, sea: number, radius: number) {
  const blend = (1 - smoothstep(COAST_BAND * 0.55, COAST_BAND, Math.abs(coarse - sea))) *
    (1 - smoothstep(COAST_RADIUS - 1500, COAST_RADIUS, radius))
  // Survey bathymetry can jump hundreds of metres between adjacent coastal
  // cells. Do not pull that discontinuity into a narrow visible patch: it
  // would create a new vertical wall instead of refining the waterline.
  const relief = Math.max(-4, Math.min(4, detailed - coarse))
  return coarse + relief * blend
}
