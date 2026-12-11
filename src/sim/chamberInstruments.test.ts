import { describe, expect, it } from 'vitest'
import { typeDefaults } from './data'
import { chamberInstruments, ChamberInstrumentResponse } from './chamberInstruments'

describe('live analog chamber instruments', () => {
  it('charges with formation, discharges during eruption and clears on reset', () => {
    const params = typeDefaults('strato')
    const early = chamberInstruments(params, 'forming', 0.15)
    const late = chamberInstruments(params, 'forming', 0.8)
    const ready = chamberInstruments(params, 'armed', 1)
    expect(late.pressure).toBeGreaterThan(early.pressure)
    expect(late.temperature).toBeGreaterThan(early.temperature)
    expect(ready.pressure).toBe(params.pressure)
    expect(ready.temperature).toBe(params.temperature)
    const tail = chamberInstruments(params, 'erupting', 0.9)
    expect(tail.pressure).toBeLessThan(ready.pressure * 0.3)
    expect(chamberInstruments(params, 'aftermath', 1, 0).temperature).toBeLessThan(tail.temperature)
    expect(chamberInstruments(params, 'idle', 0)).toEqual({ pressure: 0, temperature: 20 })
  })

  it('releases pressure when a visible formation flow advances and responds to its heat', () => {
    const params = typeDefaults('strato')
    const quiet = chamberInstruments(params, 'forming', 0.5, 0, { kind: 'strato' })
    const flowing = chamberInstruments(params, 'forming', 0.5, 0, { kind: 'strato', discharge: 1, heat: 1 })
    expect(flowing.pressure).toBeLessThan(quiet.pressure - params.pressure * 0.2)
    expect(flowing.temperature).toBeGreaterThan(quiet.temperature)
    const cooled = chamberInstruments(params, 'forming', 0.5, 0, { kind: 'strato', heat: 0.1 })
    expect(cooled.temperature).toBeLessThan(flowing.temperature)
  })

  it('charges ahead of a scheduled formation vent opening and drops with a tephra burst', () => {
    const params = typeDefaults('strato')
    const before = chamberInstruments(params, 'forming', 0.229, 0, { kind: 'strato' })
    const burst = chamberInstruments(params, 'forming', 0.23, 0, { kind: 'strato', burst: 1 })
    expect(before.pressure).toBeGreaterThan(burst.pressure)
    expect(before.temperature).toBeGreaterThan(burst.temperature)
  })

  it('responds to the actual blast timestamp with a kick followed by decompression', () => {
    const params = typeDefaults('strato')
    const waiting = chamberInstruments(params, 'erupting', 0, 0.45, { blastAge: Infinity, blastStrength: 1 })
    const explosion = chamberInstruments(params, 'erupting', 0, 0.45, { blastAge: 0, blastStrength: 1 })
    const vented = chamberInstruments(params, 'erupting', 0.02, 0.45, { blastAge: 0.8, blastStrength: 1 })
    expect(explosion.pressure).toBeGreaterThan(waiting.pressure)
    expect(vented.pressure).toBeLessThan(waiting.pressure * 0.75)
    expect(vented.temperature).toBeLessThan(waiting.temperature)
  })

  it('tracks eruption discharge pulses instead of phase-wide cosmetic flutter', () => {
    const params = typeDefaults('shield')
    const quiet = chamberInstruments(params, 'erupting', 0.3, 1, { discharge: 0, heat: 0.4 })
    const jet = chamberInstruments(params, 'erupting', 0.3, 1, { discharge: 1, heat: 1 })
    expect(jet.pressure).toBeLessThan(quiet.pressure)
    expect(jet.temperature).toBeGreaterThan(quiet.temperature)
  })

  it('models chamber withdrawal during caldera collapse', () => {
    const params = typeDefaults('caldera')
    const full = chamberInstruments(params, 'forming', 0.4, 0, { kind: 'caldera' })
    const collapsed = chamberInstruments(params, 'forming', 0.7, 0, { kind: 'caldera', collapse: 1 })
    expect(collapsed.pressure).toBeLessThan(full.pressure * 0.4)
  })

  it('uses faster pressure response than thermal response and clears all inertia on reset', () => {
    const response = new ChamberInstrumentResponse()
    response.step({ pressure: 200, temperature: 1200 }, 0.1, 'erupting')
    expect(response.pressure / 200).toBeGreaterThan((response.temperature - 20) / 1180)
    response.step({ pressure: 200, temperature: 1200 }, 0.1, 'idle')
    expect(response.pressure).toBe(0)
    expect(response.temperature).toBe(20)
  })

  it('keeps instrument inertia independent of frame rate', () => {
    const a = new ChamberInstrumentResponse(), b = new ChamberInstrumentResponse()
    for (let i = 0; i < 60; i++) a.step({ pressure: 200, temperature: 1200 }, 1 / 60, 'forming')
    for (let i = 0; i < 30; i++) b.step({ pressure: 200, temperature: 1200 }, 1 / 30, 'forming')
    expect(a.pressure).toBeCloseTo(b.pressure, 8)
    expect(a.temperature).toBeCloseTo(b.temperature, 8)
  })

  it('adds a short pressure-only lever kick, before the later eruption blast', () => {
    const params = typeDefaults('strato')
    const base = chamberInstruments(params, 'forming', 0.001, 0)
    const pulled = chamberInstruments(params, 'forming', 0.001, 0, { leverAge: 0.12 })
    expect(pulled.pressure).toBeGreaterThan(base.pressure + 100)
    expect(pulled.temperature).toBe(base.temperature)
    expect(chamberInstruments(params, 'forming', 0.001, 0, { leverAge: 1.2 })).toEqual(base)
    const approach = chamberInstruments(params, 'erupting', 0, 0.45, { eruptionSeconds: -2.3, leverAge: 0.12 })
    expect(approach.pressure).toBeGreaterThan(params.pressure + 100)
    expect(chamberInstruments(params, 'idle', 0, 0, { leverAge: 0.12 }).pressure).toBe(0)
  })
})
