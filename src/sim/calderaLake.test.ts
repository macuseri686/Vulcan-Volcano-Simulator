import { describe, expect, it } from 'vitest'
import { planCalderaLake } from './calderaLake'
import { TYPE_BY_ID, typeDefaults } from './data'
import { volcanoHeight } from './terrainMath'
import { findRimOutlets } from './outlets'

describe('floor-level caldera pond', () => {
  it('places a small, low pool within a dry containing perimeter', () => {
    const height = (x: number, z: number) => 500 + ((x - 1000) ** 2 + (z + 1000) ** 2) / 15000
    const pond = planCalderaLake(height, 2500, 1500)!
    expect(pond).not.toBeNull()
    expect(pond.radius).toBeLessThanOrEqual(800)
    expect(pond.level).toBeLessThan(550)
    expect(pond.level - height(pond.x, pond.z)).toBeLessThanOrEqual(45.001)
    for (let i = 0; i < 192; i++) {
      const a = i * Math.PI * 2 / 192
      expect(height(pond.x + Math.cos(a) * pond.radius, pond.z + Math.sin(a) * pond.radius)).toBeGreaterThan(pond.level)
    }
  })

  it('does not create a floating lake on an uncontained slope', () => {
    expect(planCalderaLake((x, z) => 1000 + x * 0.1 + z * 0.05, 2500)).toBeNull()
  })

  it('keeps the default caldera floor exposed rather than filling to the rim', () => {
    const type = TYPE_BY_ID.caldera, params = typeDefaults(type.id)
    const height = (x: number, z: number) => 1000 + volcanoHeight(type, params, x, z)
    const lip = Math.min(...findRimOutlets(height, type.profile.crater).map(o => o.elevation))
    const pond = planCalderaLake(height, type.profile.crater, lip)!
    expect(pond).not.toBeNull()
    expect(pond.level).toBeLessThan(lip - 60)
    expect(pond.radius).toBeLessThan(type.profile.crater * 0.35)
  })
})
