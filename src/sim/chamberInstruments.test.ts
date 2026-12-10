import { describe, expect, it } from 'vitest'
import { typeDefaults } from './data'
import { chamberInstruments } from './chamberInstruments'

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
})
