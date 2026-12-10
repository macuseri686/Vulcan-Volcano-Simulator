import { describe, expect, it } from 'vitest'
import { findRimOutlets } from './outlets'

describe('crater outlets', () => {
  it('chooses a low rim breach rather than a high point', () => {
    const outlets = findRimOutlets((x, z) => {
      const angle = Math.atan2(z, x)
      return 100 - 25 * Math.cos(angle) + Math.abs(Math.hypot(x, z) - 100) * 0.01
    }, 100, 1)
    expect(outlets[0].angle).toBeCloseTo(0, 1)
    expect(outlets[0].elevation).toBeLessThan(80)
  })

  it('can prioritize the lowest outlet on the camera-facing side', () => {
    const height = (x: number, z: number) => 100 - 25 * Math.cos(Math.atan2(z, x))
    const outlets = findRimOutlets(height, 100, 3, Math.PI)
    expect(Math.cos(outlets[0].angle - Math.PI)).toBeGreaterThan(0.45)
    expect(outlets).toHaveLength(3)
  })
})
