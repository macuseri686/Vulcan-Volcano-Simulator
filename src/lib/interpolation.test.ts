import { describe, expect, it } from 'vitest'
import { monotoneHermite } from './interpolation'

describe('formation interpolation', () => {
  it('matches end heights and has matching velocity across a monotone key', () => {
    const h = 0.0001
    const left = (t: number) => monotoneHermite(0, 1, 1, 2, 1, t)
    const right = (t: number) => monotoneHermite(1, 3, 1, 2, 1, t)
    expect(left(1)).toBeCloseTo(right(0), 10)
    expect((left(1) - left(1 - h)) / h).toBeCloseTo((right(h) - right(0)) / h, 2)
  })

  it('does not overshoot a turning point', () => {
    for (let i = 0; i <= 100; i++) {
      const value = monotoneHermite(0, 1, 1, -1, 1, i / 100)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
  })
})
