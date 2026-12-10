import { describe, expect, it } from 'vitest'
import { exposedGlacierIce, mappedIceWeight } from './glacier'

describe('mapped glacier', () => {
  it('only reveals ice on the surveyed snow/ice footprint of the glacial site', () => {
    expect(mappedIceWeight('glacier', 70, 1)).toBe(1)
    expect(mappedIceWeight('glacier', 70, 0.45)).toBeGreaterThan(0)
    expect(mappedIceWeight('glacier', 70, 0.2)).toBe(0)
    expect(mappedIceWeight('glacial', 70, 1)).toBe(0)
    expect(mappedIceWeight('glacier', 10, 1)).toBe(0)
    expect(mappedIceWeight('glacier', null, 1)).toBe(0)
  })
  it('shows weathered blue ice on low ablation tongues and firn high up', () => {
    expect(exposedGlacierIce(1500)).toBe(1)
    expect(exposedGlacierIce(2250)).toBeCloseTo(0.5, 1)
    expect(exposedGlacierIce(3000)).toBe(0)
  })
})
