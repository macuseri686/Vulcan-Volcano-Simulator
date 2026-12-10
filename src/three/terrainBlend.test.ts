import { describe, expect, it } from 'vitest'
import { softenDryWeights, lavaStoneWeights, DRY_TERRAIN_BLEND_GLSL } from './terrainBlend'

describe('dry terrain contacts', () => {
  it('broadens rock/grass/ash/sand blends without changing snow coverage', () => {
    const original = [.57, .03, .06, .04] // remaining .30 belongs to snow
    const result = softenDryWeights(original, [-.5, .3, .1, -.2])
    expect(result.reduce((a, b) => a + b, 0)).toBeCloseTo(.7)
    expect(result.every(w => w >= 0 && Number.isFinite(w))).toBe(true)
    expect(result[0]).toBeLessThan(original[0])
    expect(result[1]).toBeGreaterThan(original[1])
    expect(result[2]).toBeGreaterThan(original[2])
    expect(result[3]).toBeGreaterThan(original[3])
  })

  it('does not reintroduce vegetation over pure lava stone or absent materials', () => {
    expect(softenDryWeights([1, 0, 0, 0], [.5, .5, .5, .5])).toEqual([1, 0, 0, 0])
    expect(softenDryWeights([0, 0, 0, 0], [.5, .5, .5, .5])).toEqual([0, 0, 0, 0])
    expect(DRY_TERRAIN_BLEND_GLSL).toContain('vec2 world')
    expect(DRY_TERRAIN_BLEND_GLSL).not.toContain('step(')
  })

  it('lets snow cover cooled lava stone without allowing vegetation to regrow', () => {
    expect(lavaStoneWeights([.2, .1, .6, .1], 1)).toEqual([.4, 0, .6, 0])
    expect(lavaStoneWeights([.4, .2, 0, .4], 1)).toEqual([1, 0, 0, 0])
    for (const coverage of [0, .2, .5, 1]) {
      const weights = lavaStoneWeights([.2, .1, .6, .1], coverage)
      expect(weights[2]).toBe(.6)
      expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
    }
  })
})
