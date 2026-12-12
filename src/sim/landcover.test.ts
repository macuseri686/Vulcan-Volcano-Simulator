import { describe, expect, it } from 'vitest'
import { landCoverAt, registerLandCover, vegetationWeightAt, surfaceCoverPixels } from './landcover'

describe('surveyed land cover', () => {
  it('preserves full-resolution vegetation separately from tree canopy', () => {
    const mask = surfaceCoverPixels(new Uint8Array([10,30,60,80]))
    expect(Array.from(mask)).toEqual([255,199,0,255,0,140,0,255,0,0,0,255,0,0,0,255])
  })
  it('blends material fractions continuously across categorical pixel boundaries', () => {
    registerLandCover('blend-tile', {
      width: 2, height: 2, span: 200,
      data: new Uint8Array([10, 60, 10, 60]),
    })
    expect(vegetationWeightAt('blend-tile', -50, 0)).toBeCloseTo(0.78)
    expect(vegetationWeightAt('blend-tile', 0, 0)).toBeCloseTo(0.39)
    expect(vegetationWeightAt('blend-tile', 50, 0)).toBeCloseTo(0)
    expect(Math.abs(vegetationWeightAt('blend-tile', -0.01, 0)! -
      vegetationWeightAt('blend-tile', 0.01, 0)!)).toBeLessThan(0.001)
  })
  it('samples the matching world coordinates and rejects points outside the survey', () => {
    registerLandCover('test-tile', {
      width: 2, height: 2, span: 200,
      data: new Uint8Array([10, 30, 80, 60]),
    })
    expect(landCoverAt('test-tile', -50, -50)).toBe(10)
    expect(landCoverAt('test-tile', 50, -50)).toBe(30)
    expect(landCoverAt('test-tile', -50, 50)).toBe(80)
    expect(landCoverAt('test-tile', 50, 50)).toBe(60)
    expect(landCoverAt('test-tile', 101, 0)).toBeNull()
  })
})
