import { smoothstep } from '../lib/noise'

/**
 * SRTM already measures the glacier's surface, not the bed underneath it.
 * WorldCover 70 identifies its surveyed snow/ice footprint. Do not excavate
 * a synthetic valley or put an unrelated ribbon above these elevations.
 */
export function mappedIceWeight(environment: string, cover: number | null, normalY: number) {
  if (environment !== 'glacier' || cover !== 70) return 0
  return smoothstep(0.35, 0.82, normalY)
}

export function exposedGlacierIce(elevation: number) {
  // Low ablation tongues expose old blue-grey ice; high accumulation basins
  // remain firn-covered. This changes material, never surveyed topography.
  return 1 - smoothstep(1700, 2800, elevation)
}
