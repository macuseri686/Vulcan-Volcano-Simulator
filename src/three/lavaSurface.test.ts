import { describe, expect, it } from 'vitest'
import { clipLakeToBed, lakeSurfaceGeometry } from './lavaSurface'

describe('lava lake surface', () => {
  it('clips exposed central islands without collapsing the outer lake to the island radius', () => {
    const source = lakeSurfaceGeometry(new Float32Array(64).fill(100))
    const lake = clipLakeToBed(source, (x, z) => 35 - Math.hypot(x, z), 0)
    const p = lake.getAttribute('position')
    let maxRadius = 0
    for (let i = 0; i < p.count; i++) {
      const radius = Math.hypot(p.getX(i), p.getZ(i))
      expect(radius).toBeGreaterThan(34.8)
      maxRadius = Math.max(maxRadius, radius)
      expect(p.getY(i)).toBe(0)
    }
    expect(maxRadius).toBeCloseTo(100, 3)
    lake.dispose()
    source.dispose()
  })
  it('has interior vertices for heave and retains its irregular, fixed shoreline', () => {
    const shores = Float32Array.from({ length: 64 }, (_, i) => 100 + 15 * Math.sin(i * Math.PI / 16))
    const rings = 24
    const geometry = lakeSurfaceGeometry(shores, rings)
    const p = geometry.getAttribute('position'), uv = geometry.getAttribute('uv')
    expect(p.count).toBe((rings + 1) * 65)
    let interior = 0
    for (let i = 0; i < p.count; i++) {
      const radialUV = Math.hypot(uv.getX(i) * 2 - 1, uv.getY(i) * 2 - 1)
      if (radialUV > 0.01 && radialUV < 0.99) interior++
      expect(Number.isFinite(p.getX(i) + p.getZ(i))).toBe(true)
    }
    expect(interior).toBeGreaterThan(1000)
    for (let j = 0; j < shores.length; j++) {
      const i = rings * 65 + j
      expect(Math.hypot(p.getX(i), p.getZ(i))).toBeCloseTo(shores[j], 3)
    }
    geometry.dispose()
  })

  it('resolves a narrow contact-line meniscus with metre-space shore distances', () => {
    const geometry = lakeSurfaceGeometry(new Float32Array(64).fill(100))
    const shore = geometry.getAttribute('aShore')
    const p = geometry.getAttribute('position')
    for (let ring = 0; ring <= 40; ring++) {
      const i = ring * 65
      expect(shore.getX(i)).toBeCloseTo(100 - Math.hypot(p.getX(i), p.getZ(i)), 3)
    }
    expect(shore.getX(40 * 65)).toBe(0)
    expect(shore.getX(39 * 65)).toBeGreaterThan(0)
    expect(shore.getX(39 * 65)).toBeLessThan(1)
    geometry.dispose()
  })
})
