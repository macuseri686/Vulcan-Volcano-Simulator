import { describe, expect, it } from 'vitest'
import { tsunamiAmplitude, TSUNAMI_PROFILE } from './tsunamiProfile'

describe('visible shared tsunami train', () => {
  it('has a resolved broad front and a discernible offshore displacement', () => {
    expect(TSUNAMI_PROFILE.width).toBeGreaterThanOrEqual(400)
    expect(tsunamiAmplitude(500, 1)).toBeGreaterThanOrEqual(80)
    expect(TSUNAMI_PROFILE.crestWidth).toBeLessThan(.5)
  })
  it('shoals without exceeding shallow water depth and stays off on land', () => {
    expect(tsunamiAmplitude(250, 1)).toBeGreaterThan(tsunamiAmplitude(500, 1))
    expect(tsunamiAmplitude(5, 1)).toBeLessThan(5)
    expect(tsunamiAmplitude(-2, 1)).toBe(0)
    expect(tsunamiAmplitude(500, 0)).toBe(0)
  })
})
