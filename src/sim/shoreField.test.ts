import { describe, expect, it } from 'vitest'
import { makeShoreField } from './shoreField'
import { COAST_BAND, COAST_RADIUS, coastalSurfaceHeight } from './coastalSurface'

describe('signed shore field', () => {
  it('preserves fractional depths and locates a sub-cell shoreline', () => {
    const depth = new Float32Array(25)
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) depth[y * 5 + x] = (x - 1.25) * .2
    const field = makeShoreField(depth, 5, 10)
    for (let x = 0; x < 5; x++) {
      const i = (10 + x) * 4
      expect(field[i]).toBe(depth[10 + x])
      expect(field[i + 1]).toBeCloseTo(1)
      expect(field[i + 2]).toBeCloseTo(0)
      expect(field[i + 3]).toBeCloseTo((x - 1.25) * 10)
    }
  })

  it('handles wholly submerged or dry maps without invalid normals', () => {
    for (const value of [-400, 800]) {
      const field = makeShoreField(new Float32Array(49).fill(value), 7, 20)
      expect(Array.from(field).every(Number.isFinite)).toBe(true)
      expect(Math.sign(field[3])).toBe(Math.sign(value))
    }
  })

  it('points away from land on a curved island', () => {
    const size = 21, depth = new Float32Array(size * size)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
      depth[y * size + x] = Math.hypot(x - 10, y - 10) - 4.5
    const field = makeShoreField(depth, size, 1)
    expect(field[(10 * size + 17) * 4 + 1]).toBeGreaterThan(.99)
    expect(field[(17 * size + 10) * 4 + 2]).toBeGreaterThan(.99)
    expect(field[(10 * size + 10) * 4 + 3]).toBeLessThan(0)
  })
})

describe('bounded shoreline refinement', () => {
  it('uses detailed elevation at the waterline with arbitrary sea levels', () => {
    expect(coastalSurfaceHeight(120, 123.5, 120, 1000)).toBe(123.5)
  })
  it('joins the original terrain at both refinement boundaries', () => {
    expect(coastalSurfaceHeight(COAST_BAND, -3, 0, 1000)).toBe(COAST_BAND)
    expect(coastalSurfaceHeight(1, -3, 0, COAST_RADIUS)).toBe(1)
  })
  it('blends continuously rather than lifting the coast above the mesh', () => {
    const a = coastalSurfaceHeight(COAST_BAND - .001, -3, 0, 1000)
    expect(a).toBeCloseTo(COAST_BAND - .001, 5)
    expect(coastalSurfaceHeight(0, 0, 0, 1000)).toBe(0)
  })
  it('bounds survey discontinuities instead of raising vertical coastal walls', () => {
    expect(coastalSurfaceHeight(0, -800, 0, 1000)).toBe(-4)
    expect(coastalSurfaceHeight(0, 800, 0, 1000)).toBe(4)
  })
})
