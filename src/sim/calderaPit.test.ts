import { describe, expect, it } from 'vitest'
import { calderaPit, calderaPitDepth } from './calderaPit'
import { TYPE_BY_ID } from './data'
import { planCalderaLakeSteps } from './calderaLake'

describe('erupted caldera collapse pit', () => {
  it('opens a real depression inside the rim, with a low contained lava lake', () => {
    const type = TYPE_BY_ID.caldera, pit = calderaPit(type)
    expect(calderaPitDepth(type, pit.x, pit.z, 0)).toBe(0)
    expect(calderaPitDepth(type, pit.x, pit.z, 0.5)).toBeGreaterThan(350)
    expect(calderaPitDepth(type, pit.x + pit.radius * 1.2, pit.z, 0.5)).toBe(0)
    const height = (x: number, z: number) => 1500 - calderaPitDepth(type, x, z, 0.5)
    const steps = planCalderaLakeSteps(height, type.profile.crater, 2100, 0, pit)
    let step = steps.next()
    while (!step.done) step = steps.next()
    const lake = step.value!
    expect(lake).not.toBeNull()
    expect(lake.level).toBeLessThan(1200)
    expect(Math.hypot(lake.x - pit.x, lake.z - pit.z)).toBeLessThan(pit.radius * 0.5)
    for (let i = 0; i < 192; i++) {
      const a = i * Math.PI * 2 / 192
      expect(height(lake.x + Math.cos(a) * lake.radius, lake.z + Math.sin(a) * lake.radius)).toBeGreaterThan(lake.level)
    }
  })
})
