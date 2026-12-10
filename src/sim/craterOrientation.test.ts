import { afterEach, describe, expect, it } from 'vitest'
import { ENV_BY_ID, TYPE_BY_ID, typeDefaults } from './data'
import { craterRotation } from './craterOrientation'
import { registerCraterSurvey, surveyedCraterHeight } from './craterSurvey'
import { baseHeight, formationHeight, terrainHeight, volcanoHeight } from './terrainMath'

afterEach(() => registerCraterSurvey(null))

describe('coast stratovolcano mouth orientation', () => {
  it('applies the half-turn only to the stratovolcano on the coast', () => {
    expect(craterRotation(ENV_BY_ID.coast, TYPE_BY_ID.strato)).toBe(Math.PI)
    for (const env of Object.values(ENV_BY_ID))
      if (env.id !== 'coast') expect(craterRotation(env, TYPE_BY_ID.strato)).toBe(0)
    for (const type of Object.values(TYPE_BY_ID))
      if (type.id !== 'strato') expect(craterRotation(ENV_BY_ID.coast, type)).toBe(0)
  })

  it('rotates the surveyed mouth without rotating the outer mountain or coastal terrain', () => {
    registerCraterSurvey({
      width: 5, height: 5, spanX: 2500, spanZ: 2500, scale: 1,
      centrePx: [2, 2], floor: 2000, rim: 2200, rimRadius: 1000, rimRadiusByAngle: [],
      data: Uint16Array.from({ length: 25 }, (_, i) => 2000 + (i % 5) * 50 + Math.floor(i / 5) * 20),
    })
    const type = TYPE_BY_ID.strato, params = typeDefaults(type.id), coast = ENV_BY_ID.coast
    const x = 80, z = -50
    const normal = volcanoHeight(type, params, x, z)
    const rotated = volcanoHeight(type, params, x, z, 1, Math.PI)
    const expectedDifference = surveyedCraterHeight(type, -x, -z, 2400, 2400)! -
      surveyedCraterHeight(type, x, z, 2400, 2400)!
    expect(rotated - normal).toBeCloseTo(expectedDifference, 6)
    expect(rotated).not.toBeCloseTo(normal, 2)
    expect(terrainHeight(coast, type, params, x, z)).toBeCloseTo(
      baseHeight(coast, 0, 0, type.profile.radius) + rotated, 6)
    expect(formationHeight(type, params, x, z, 1, Math.PI)).toBeCloseTo(rotated, 6)
    for (const angle of [0, 0.7, 1.8, 3, 4.4]) {
      const px = Math.cos(angle) * type.profile.crater * 2.4
      const pz = Math.sin(angle) * type.profile.crater * 2.4
      expect(volcanoHeight(type, params, px, pz, 1, Math.PI)).toBe(volcanoHeight(type, params, px, pz))
    }
  })
})
