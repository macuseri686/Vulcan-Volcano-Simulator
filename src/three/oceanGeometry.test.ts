import { describe, expect, it } from 'vitest'
import { createOceanGeometry } from './oceanGeometry'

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
})
