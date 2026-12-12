import { describe, expect, it } from 'vitest'
import { coastalSandCoverage } from './beachBlend'

describe('per-fragment coastal materials', () => {
  it('blends sand over a broad inland distance instead of a vertex class boundary', () => {
    const samples = Array.from({ length: 64 }, (_, i) => coastalSandCoverage(32 + i, 1, 0))
    expect(samples[0]).toBe(1)
    expect(samples[63]).toBe(0)
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeLessThanOrEqual(samples[i - 1])
      expect(samples[i - 1] - samples[i]).toBeLessThan(.025)
    }
  })
  it('permits continuous small-scale irregularity without square material cells', () => {
    const a = coastalSandCoverage(60, .98, -10)
    const b = coastalSandCoverage(60, .98, 10)
    expect(a).toBeGreaterThan(b)
    expect(coastalSandCoverage(60, .98, .001)).toBeCloseTo(coastalSandCoverage(60, .98, 0), 4)
  })
  it('leaves inland terrain and steep rocky shores free of sand', () => {
    expect(coastalSandCoverage(150, 1, -30)).toBe(0)
    expect(coastalSandCoverage(10, .5, 0)).toBe(0)
    expect(coastalSandCoverage(-100, 1, 0)).toBe(0)
  })
})
