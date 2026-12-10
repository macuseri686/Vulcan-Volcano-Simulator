import { describe, expect, it } from 'vitest'
import { TYPE_BY_ID, VOLCANO_TYPES, typeDefaults } from './data'
import { fissureTrace, formationHeight, volcanoHeight } from './terrainMath'

describe('formation', () => {
  it('has a broad crater floor without an angular singularity at the vent', () => {
    const type = TYPE_BY_ID.strato
    const params = typeDefaults(type.id)
    const centre = volcanoHeight(type, params, 0, 0)
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12
      expect(Math.abs(volcanoHeight(type, params, Math.cos(angle) * 0.01, Math.sin(angle) * 0.01) - centre))
        .toBeLessThan(1)
      expect(volcanoHeight(type, params, Math.cos(angle) * type.profile.crater, Math.sin(angle) * type.profile.crater))
        .toBeGreaterThan(centre + 100)
    }
  })
  it('starts at the natural terrain and ends at the finished edifice', () => {
    for (const type of VOLCANO_TYPES) {
      const params = typeDefaults(type.id)
      for (const [x, z] of [[0, 0], [200, 100], [1000, -800], [12000, 0]]) {
        expect(formationHeight(type, params, x, z, 0), type.id).toBe(0)
        expect(formationHeight(type, params, x, z, 1), type.id)
          .toBeCloseTo(volcanoHeight(type, params, x, z), 6)
        expect(Number.isFinite(formationHeight(type, params, x, z, 0.5)), type.id).toBe(true)
      }
    }
  })

  it('builds a caldera before its summit collapses', () => {
    const type = VOLCANO_TYPES.find((item) => item.id === 'caldera')!
    const params = typeDefaults(type.id)
    expect(formationHeight(type, params, 0, 0, 0.56))
      .toBeGreaterThan(formationHeight(type, params, 0, 0, 1))
  })

  it('deposits a stratocone in stages rather than uniformly scaling its final profile', () => {
    const type = TYPE_BY_ID.strato
    const params = typeDefaults(type.id)
    const inner = 1000
    const outer = 3000
    const innerFraction = formationHeight(type, params, inner, 0, 0.4) / volcanoHeight(type, params, inner, 0)
    const outerFraction = formationHeight(type, params, outer, 0, 0.4) / volcanoHeight(type, params, outer, 0)
    expect(innerFraction).toBeGreaterThan(outerFraction)
  })

  it('keeps the fissure open along its length rather than only at the centre', () => {
    const type = TYPE_BY_ID.fissure
    const params = typeDefaults(type.id)
    for (const z of [-35000, -25000, -2500, 0, 2500, 25000, 35000]) {
      const trace = fissureTrace(z)
      expect(volcanoHeight(type, params, trace, z))
        .toBeLessThan(volcanoHeight(type, params, trace + 900, z))
    }
  })
})
