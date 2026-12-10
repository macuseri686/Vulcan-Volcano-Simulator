import { describe, expect, it } from 'vitest'
import { registerLandCover } from './landcover'
import { isWaterContact } from './waterContact'

describe('lava and water contacts', () => {
  it('recognizes inland mapped water without treating dry land as ocean', () => {
    registerLandCover('water-contact-test', {
      width: 2, height: 1, span: 200, data: new Uint8Array([80, 10]),
    })
    const inland = { id: 'water-contact-test', water: false, seaLevel: 0 }
    expect(isWaterContact(inland, -50, 0, 1900)).toBe(true)
    expect(isWaterContact(inland, 50, 0, -10)).toBe(false)
  })

  it('recognizes sea-level contact only where an ocean is enabled', () => {
    const sea = { id: 'unmapped-ocean-test', water: true, seaLevel: 10 }
    expect(isWaterContact(sea, 0, 0, 11)).toBe(true)
    expect(isWaterContact(sea, 0, 0, 20)).toBe(false)
  })
})
