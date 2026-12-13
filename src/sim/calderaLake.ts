import { calderaVentDepth } from './calderaSequence'

export interface CalderaPond {
  x: number
  z: number
  radius: number
  level: number
}

/**
 * A local pond on the collapsed floor, not a rim-height flood filling the
 * entire caldera. Every candidate must have a containing dry perimeter.
 */
export function planCalderaLake(
  height: (x: number, z: number) => number,
  craterRadius: number,
  outerLip = Infinity,
  viewAngle?: number,
): CalderaPond | null {
  const steps = planCalderaLakeSteps(height, craterRadius, outerLip, viewAngle)
  let next = steps.next()
  while (!next.done) next = steps.next()
  return next.value
}

export function* planCalderaLakeSteps(
  height: (x: number, z: number) => number,
  craterRadius: number,
  outerLip = Infinity,
  viewAngle?: number,
  region?: { x: number; z: number; radius: number },
): Generator<void, CalderaPond | null> {
  let fallback: CalderaPond | null = null
  let fallbackArea = 0
  for (const fraction of [0.30, 0.24, 0.16, 0.10]) {
    const radius = Math.min(800, craterRadius * fraction)
    let best: CalderaPond | null = null
    let bestArea = 0
    let bestScore = 0
    for (let ring = 0; ring <= 5; ring++) {
      const r = region ? region.radius * ring * 0.08 : craterRadius * (0.22 + ring * 0.085)
      for (let sector = 0; sector < 24; sector++) {
        yield
        const angle = sector * Math.PI / 12
        const x = (region?.x ?? 0) + Math.cos(angle) * r
        const z = (region?.z ?? 0) + Math.sin(angle) * r
        // An open conduit is not a retaining depression on the floor.
        if (calderaVentDepth(craterRadius,x,z)>0) continue
        const floor = height(x, z)
        let edge = Infinity
        // Match the rendered lake's 192 shoreline vertices so a narrow DEM
        // gully cannot slip between coarse probes and leave a floating edge.
        for (let i = 0; i < 192; i++) {
          const a = i * Math.PI * 2 / 192
          edge = Math.min(edge, height(x + Math.cos(a) * radius, z + Math.sin(a) * radius))
        }
        const level = Math.min(floor + 45, edge - 2, outerLip - 60)
        if (level < floor + 4) continue
        // Prefer an appreciable exposed pool, not the deepest tiny crevice.
        // Equal-area radial probes estimate the clipped water footprint.
        let wet = 0
        for (let band = 0; band < 4; band++) {
          const probe = radius * Math.sqrt((band + 0.5) / 4)
          for (let i = 0; i < 16; i++) {
            const a = i * Math.PI / 8
            if (height(x + Math.cos(a) * probe, z + Math.sin(a) * probe) < level) wet++
          }
        }
        const area = Math.PI * radius * radius * wet / 64
        const frontage = viewAngle === undefined ? 1 : 0.75 + 0.25 * Math.cos(angle - viewAngle)
        const score = area * frontage
        if (score <= bestScore) continue
        bestScore = score
        bestArea = area
        best = { x, z, radius, level }
      }
    }
    if (best && bestArea > Math.PI * radius * radius * 0.24) return best
    if (bestArea > fallbackArea) { fallback = best; fallbackArea = bestArea }
  }
  // Do not invent a floating disc when a site has no retaining depression.
  return fallback
}
