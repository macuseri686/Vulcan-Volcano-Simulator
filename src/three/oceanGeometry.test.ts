import { describe, expect, it } from 'vitest'
import { createOceanGeometry, oceanRingRadius } from './oceanGeometry'

describe('adaptive ocean geometry', () => {
  it('covers the horizon with finer cells near the camera and upward faces', () => {
    const geometry = createOceanGeometry(8, 12, 1000)
    const p = geometry.getAttribute('position')
    expect(p.count).toBe(1 + 8 * 12)
    expect(geometry.index!.count).toBe(12 * 3 + 7 * 12 * 6)
    expect(Math.hypot(p.getX(1), p.getZ(1))).toBeLessThan(10)
    expect(Math.hypot(p.getX(1 + 7 * 12), p.getZ(1 + 7 * 12))).toBeCloseTo(1000)
    const a = geometry.index!.getX(0), b = geometry.index!.getX(1), c = geometry.index!.getX(2)
    const up = (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) -
      (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a))
    expect(up).toBeGreaterThan(0)
    geometry.dispose()
  })
  it('reserves a dense near field for actual chop and records the geometry sampling footprint', () => {
    const geometry = createOceanGeometry()
    const p = geometry.getAttribute('position'), spacing = geometry.getAttribute('aWaveSpacing')
    expect(spacing.count).toBe(p.count)
    expect(spacing.getX(1)).toBeGreaterThan(0)
    expect(spacing.getX(p.count - 1)).toBeGreaterThan(1000)
    let ring = 1
    while (oceanRingRadius(ring, 256, 90000) < 500) ring++
    expect(oceanRingRadius(ring, 256, 90000)-oceanRingRadius(ring-1, 256, 90000)).toBeLessThan(11)
    expect(Array.from(spacing.array).every(Number.isFinite)).toBe(true)
    geometry.dispose()
  })
})
