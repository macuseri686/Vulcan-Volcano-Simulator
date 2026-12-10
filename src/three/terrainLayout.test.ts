import { describe, expect, it } from 'vitest'
import { WORLD_RADIUS } from '../sim/terrainMath'
import { TERRAIN_RINGS, TERRAIN_SEGMENTS, terrainRingIndex, terrainRingRadius } from './terrainLayout'

describe('volcano and orbit terrain resolution', () => {
  it('inverts every radial band continuously, including the horizon', () => {
    let previous = -1
    for (let i = 0; i <= TERRAIN_RINGS * 4; i++) {
      const ring = i / 4
      const radius = terrainRingRadius(ring)
      expect(radius).toBeGreaterThan(previous)
      expect(terrainRingIndex(radius)).toBeCloseTo(ring, 8)
      previous = radius
    }
    expect(terrainRingRadius(TERRAIN_RINGS)).toBe(WORLD_RADIUS)
  })

  it('retains crater detail and keeps the flanks/orbit below 65m radial spacing', () => {
    for (const radius of [250, 600, 1000, 3000, 6000, 10000, 15000]) {
      const band = Math.ceil(terrainRingIndex(radius))
      const spacing = terrainRingRadius(band) - terrainRingRadius(band - 1)
      expect(spacing).toBeLessThan(radius <= 1000 ? 12 : 65)
    }
    expect(2 * Math.PI * 6000 / TERRAIN_SEGMENTS).toBeLessThan(60)
    // Detail is deliberately not spread uniformly over the whole 88km scene.
    expect((TERRAIN_RINGS + 1) * TERRAIN_SEGMENTS).toBeLessThan(350000)
  })
})
