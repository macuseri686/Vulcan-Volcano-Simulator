import { describe, expect, it } from 'vitest'
import { ENVIRONMENTS } from '../sim/data'
import { makeSiteMap } from './siteMaps'

describe('environment map thumbnails', () => {
  it('keeps every field site distinct and renders finite local terrain charts', () => {
    const maps = ENVIRONMENTS.map(env => makeSiteMap(env))
    expect(new Set(maps.map(map => JSON.stringify(map))).size).toBe(ENVIRONMENTS.length)
    for (const map of maps) {
      expect(map.bands.length).toBeGreaterThan(0)
      expect(map.contours).toContain('M')
      expect(JSON.stringify(map)).not.toMatch(/NaN|Infinity|https?:/)
      expect(map.bands.every(band => band.path.startsWith('M'))).toBe(true)
    }
    expect(maps[0].bands.some(band => band.color === '#426e79')).toBe(true)
  })
})
