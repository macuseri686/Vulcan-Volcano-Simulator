import { afterEach, describe, expect, it } from 'vitest'
import { TYPE_BY_ID, typeDefaults } from './data'
import { registerCraterSurvey, surveyedCraterHeight } from './craterSurvey'
import { volcanoHeight } from './terrainMath'

afterEach(() => registerCraterSurvey(null))

function registerSlope() {
  // A surveyed east-facing slope, with a small raised centre.
  const data = new Uint16Array(25)
  for (let z = 0; z < 5; z++)
    for (let x = 0; x < 5; x++) data[z * 5 + x] = 2000 + x * 50
  registerCraterSurvey({
    width: 5, height: 5, spanX: 2500, spanZ: 2500, scale: 1,
    data, centrePx: [2, 2], floor: 2000, rim: 2200,
    rimRadius: 1000, rimRadiusByAngle: [],
  })
}

describe('surveyed stratovolcano', () => {
  it('preserves surveyed slope and centre detail without a circular lake-bed cut', () => {
    registerSlope()
    const type = TYPE_BY_ID.strato
    const h = (x: number) => surveyedCraterHeight(type, x, 0, 2400, 2400)!
    // Survey slope = 50 / 500, unchanged by isotropic scaling.
    expect(h(40) - h(0)).toBeCloseTo(4, 6)
    expect(h(80) - h(40)).toBeCloseTo(4, 6)
    expect(h(0)).toBeCloseTo(2400 - 100 * type.profile.crater / 1000, 6)
  })

  it('joins the edifice without the fallback notch cutting a circular step', () => {
    registerSlope()
    const type = TYPE_BY_ID.strato
    const params = typeDefaults(type.id)
    for (let i = 0; i < 72; i++) {
      const angle = i * Math.PI / 36
      const at = (r: number) => volcanoHeight(type, params, Math.cos(angle) * r, Math.sin(angle) * r)
      const boundary = type.profile.crater * 1.9
      expect(Math.abs(at(boundary + 0.01) - at(boundary - 0.01))).toBeLessThan(0.1)
    }
  })
})
