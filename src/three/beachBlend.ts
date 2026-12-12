import { smoothstep } from '../lib/noise'

/** Metres inland, not interpolated vertex sand classes or raster elevation. */
export function coastalSandCoverage(inland: number, slope: number, edgeShift: number) {
  return (1 - smoothstep(32, 95, inland + edgeShift)) *
    smoothstep(-55, -5, inland) * smoothstep(.65, .96, slope)
}

export const BEACH_BLEND_GLSL = /* glsl */ `
  float coastalSandCoverage(float inland, float slope, float edgeShift) {
    return (1.0-smoothstep(32.0,95.0,inland+edgeShift)) *
      smoothstep(-55.0,-5.0,inland) * smoothstep(.65,.96,slope);
  }
`
