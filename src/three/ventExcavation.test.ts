import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { makeVentExcavation, STRATO_SPILL_ANGLES } from './ventExcavation'
import { registerCraterSurvey, type CraterSurvey } from '../sim/craterSurvey'
import { TYPE_BY_ID, typeDefaults } from '../sim/data'
import { volcanoHeight } from '../sim/terrainMath'
import { findRimOutlets } from '../sim/outlets'

afterEach(() => registerCraterSurvey(null))

describe('breached crater excavation', () => {
  it('rotates the excavation and all three spill cuts with the coastal mouth', () => {
    const height = (x: number, z: number) => 1200 + 210 * Math.exp(-(x * x + z * z) / 90000) + z * 0.05
    const normal = makeVentExcavation(470, height)
    const turned = makeVentExcavation(470, (x, z) => height(-x, -z), Math.PI)
    for (let x = -900; x <= 900; x += 90)
      for (let z = -900; z <= 900; z += 90)
        expect(turned.depth(-x, -z)).toBeCloseTo(normal.depth(x, z), 5)
  })
  it('opens three separate surveyed-crater spillways at the lowest lake level', () => {
    const metadata = JSON.parse(readFileSync(new URL('../../public/assets/dem/sthelens.json', import.meta.url), 'utf8'))
    const binary = readFileSync(new URL('../../public/assets/dem/sthelens.bin', import.meta.url))
    registerCraterSurvey({
      ...metadata, data: new Uint16Array(binary.buffer, binary.byteOffset, binary.byteLength / 2),
    } as CraterSurvey)
    const type = TYPE_BY_ID.strato, params = typeDefaults(type.id)
    const original = (x: number, z: number) => volcanoHeight(type, params, x, z)
    const cut = makeVentExcavation(type.profile.crater, original)
    const bed = (x: number, z: number) => original(x, z) - cut.depth(x, z)
    const outlets = findRimOutlets(bed, type.profile.crater, 4, undefined, 0.48)
    const level = Math.min(...outlets.map(o => o.elevation)) + 2
    const active = outlets.filter(o => o.elevation <= level)
    expect(active.length, JSON.stringify(outlets.map(o => ({
      angle: o.angle * 180 / Math.PI, elevation: o.elevation,
    })))).toBeGreaterThanOrEqual(3)
    for (const angle of STRATO_SPILL_ANGLES)
      expect(active.some(o => Math.abs(Math.atan2(Math.sin(o.angle - angle), Math.cos(o.angle - angle))) < 0.2)).toBe(true)
    expect(level - bed(0, 0)).toBeLessThan(60)
  })
  it('removes the dome into the north apron without boring through the surveyed headwall', () => {
    const r = 470
    const height = (x: number, z: number) => 1000 + 210 * Math.exp(-(x * x + z * z) / 90000)
    const cut = makeVentExcavation(r, height)
    expect(cut.depth(0, 0)).toBeGreaterThan(120)
    expect(cut.depth(0, -r * 0.5)).toBeGreaterThan(cut.depth(0, r * 0.5))
    expect(cut.depth(0, r)).toBe(0)
    expect(cut.depth(r, 0)).toBe(0)
    expect(cut.depth(-r, 0)).toBe(0)
    expect(cut.depth(2000, 0)).toBe(0)
  })

  it('is continuous and nonnegative across the sampled cut', () => {
    const cut = makeVentExcavation(470, () => 1200)
    for (let x = -600; x < 600; x += 11) {
      const a = cut.depth(x, -50), b = cut.depth(x + 0.01, -50)
      expect(Number.isFinite(a)).toBe(true)
      expect(a).toBeGreaterThanOrEqual(0)
      expect(Math.abs(b - a)).toBeLessThan(0.1)
    }
  })
})
