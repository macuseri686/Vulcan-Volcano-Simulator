import { describe, expect, it } from 'vitest'
import { forestCoverChance, treeLineLimit } from './forestPlacement'

describe('scattered tree placement', () => {
  it('keeps mapped forest closed while allowing sparse trees on open cover', () => {
    expect(forestCoverChance(10, 0.72)).toBe(1)
    expect(forestCoverChance(95, 0.2)).toBe(1)
    expect(forestCoverChance(30, 0.72)).toBeGreaterThan(0)
    expect(forestCoverChance(30, 0.72)).toBeLessThan(forestCoverChance(10, 0.72))
    expect(forestCoverChance(20, 0.72)).toBeGreaterThan(forestCoverChance(30, 0.72))
  })

  it('thins open-cover trees in arid sites without removing them entirely', () => {
    const humid = forestCoverChance(30, 0.72)
    const arid = forestCoverChance(30, 0.06)
    expect(arid).toBeLessThan(humid)
    expect(arid).toBeGreaterThan(0)
  })

  it('never plants trees on bare ground, water, snow or outside the survey', () => {
    for (const cover of [0, 50, 60, 70, 80, 90, null]) {
      expect(forestCoverChance(cover, 0.8)).toBe(0)
    }
  })

  it('keeps trees below the permanent snow line', () => {
    expect(treeLineLimit(3400)).toBe(2950)
    expect(treeLineLimit(2280)).toBeLessThan(2280)
  })
})
