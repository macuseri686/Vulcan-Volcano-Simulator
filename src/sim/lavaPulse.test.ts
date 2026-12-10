import { describe, expect, it } from 'vitest'
import { ventActivity } from './lavaPulse'

describe('lava vent surges', () => {
  it('vary in time and are out of phase across vents', () => {
    const values = Array.from({ length: 100 }, (_, i) => ventActivity(0, i * 0.1))
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.5)
    expect(ventActivity(0, 2)).not.toBeCloseTo(ventActivity(1, 2), 2)
    for (const value of values) expect(value).toBeGreaterThanOrEqual(0)
  })
})
