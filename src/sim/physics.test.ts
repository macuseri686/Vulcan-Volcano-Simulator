import { describe, expect, it } from 'vitest'
import { BASE_PARAMS, ENV_BY_ID, TYPE_BY_ID, VOLCANO_TYPES, typeDefaults } from './data'
import { computeDerived } from './physics'

const env = ENV_BY_ID.mountain

describe('computeDerived', () => {
  it('returns finite, in-range values for every archetype', () => {
    for (const type of VOLCANO_TYPES) {
      const d = computeDerived(type, typeDefaults(type.id), env)
      for (const [key, value] of Object.entries(d)) {
        if (typeof value === 'number') {
          expect(Number.isFinite(value), `${type.id}.${key}`).toBe(true)
        }
      }
      expect(d.vei).toBeGreaterThanOrEqual(0)
      expect(d.vei).toBeLessThanOrEqual(8)
      expect(d.columnKm).toBeGreaterThanOrEqual(0.25)
      expect(d.columnKm).toBeLessThanOrEqual(45)
      expect(d.massRate).toBeGreaterThanOrEqual(1500)
      expect(d.hazards.length).toBeGreaterThan(0)
      expect(d.explosivity).toBeGreaterThanOrEqual(0)
      expect(d.explosivity).toBeLessThanOrEqual(100)
    }
  })

  it('raises viscosity with silica', () => {
    const type = TYPE_BY_ID.strato
    const lean = computeDerived(type, { ...BASE_PARAMS, silica: 50 }, env)
    const rich = computeDerived(type, { ...BASE_PARAMS, silica: 70 }, env)
    expect(rich.logViscosity).toBeGreaterThan(lean.logViscosity)
  })

  it('raises mass rate with chamber pressure', () => {
    const type = TYPE_BY_ID.strato
    const low = computeDerived(type, { ...BASE_PARAMS, pressure: 60 }, env)
    const high = computeDerived(type, { ...BASE_PARAMS, pressure: 200 }, env)
    expect(high.massRate).toBeGreaterThan(low.massRate)
  })

  it('raises explosivity with volatiles', () => {
    const type = TYPE_BY_ID.strato
    const dry = computeDerived(type, { ...BASE_PARAMS, volatiles: 0.8 }, env)
    const wet = computeDerived(type, { ...BASE_PARAMS, volatiles: 5 }, env)
    expect(wet.explosivity).toBeGreaterThan(dry.explosivity)
  })

  it('increases lava supply and runout when the supply rate rises', () => {
    const type = TYPE_BY_ID.shield
    const defaults = typeDefaults(type.id)
    const low = computeDerived(type, { ...defaults, supply: 2 }, ENV_BY_ID.ocean)
    const high = computeDerived(type, { ...defaults, supply: 60 }, ENV_BY_ID.ocean)
    expect(high.lavaRate).toBeGreaterThan(low.lavaRate)
    expect(high.flowKm).toBeGreaterThan(low.flowKm)
  })

  it('produces distinct default eruption styles for shield and caldera', () => {
    const shield = computeDerived(TYPE_BY_ID.shield, typeDefaults('shield'), ENV_BY_ID.ocean)
    const caldera = computeDerived(TYPE_BY_ID.caldera, typeDefaults('caldera'), ENV_BY_ID.basin)
    expect(shield.style).toBe('Hawaiian')
    expect(caldera.style).toBe('Ultra-Plinian')
    expect(caldera.columnKm).toBeGreaterThan(shield.columnKm)
  })

  it('classifies water-flooded vents as Surtseyan', () => {
    const d = computeDerived(TYPE_BY_ID.maar, { ...BASE_PARAMS, water: 85 }, env)
    expect(d.style).toBe('Surtseyan')
  })

  it('always names at least one hazard, even for a quiet effusive case', () => {
    const d = computeDerived(
      TYPE_BY_ID.shield,
      { ...BASE_PARAMS, silica: 48, volatiles: 0.5, water: 2 },
      ENV_BY_ID.rift,
    )
    expect(d.hazards.length).toBeGreaterThan(0)
  })

  it('reports snowmelt only when the site and snow line permit snow', () => {
    const type = TYPE_BY_ID.strato
    const cold = computeDerived(type, { ...BASE_PARAMS, snowLine: 1200 }, ENV_BY_ID.mountain)
    const warm = computeDerived(type, { ...BASE_PARAMS, snowLine: 10000 }, ENV_BY_ID.mountain)
    const ocean = computeDerived(type, { ...BASE_PARAMS, snowLine: 0 }, ENV_BY_ID.ocean)
    expect(cold.hazards).toContain('Snow melt / lahars')
    expect(warm.hazards).not.toContain('Snow melt / lahars')
    expect(ocean.hazards).not.toContain('Snow melt / lahars')
    const glacierLow = computeDerived(TYPE_BY_ID.cinder, { ...BASE_PARAMS, snowLine: 0 }, ENV_BY_ID.glacier)
    const glacierHigh = computeDerived(TYPE_BY_ID.cinder, { ...BASE_PARAMS, snowLine: 10000 }, ENV_BY_ID.glacier)
    expect(glacierLow.hazards).toContain('Snow melt / lahars')
    expect(glacierHigh.hazards).not.toContain('Snow melt / lahars')
  })
})
