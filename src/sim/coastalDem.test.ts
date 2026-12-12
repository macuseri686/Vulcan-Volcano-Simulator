import { describe, expect, it } from 'vitest'
import { coastalDemHeight, demHeightClamped, registerDem, type DemTile } from './dem'

function tile(land: (x: number, z: number) => boolean, sea = 0): DemTile {
  const width = 65, data = new Uint16Array(width * width), offset = 1000
  for (let z = 0; z < width; z++) for (let x = 0; x < width; x++)
    data[z * width + x] = offset + sea + (land(x, z) ? 30 : -600)
  return { width, height: width, span: 6500, data, offset, min: sea - 600, max: sea + 30 }
}

describe('interpolated DEM coastline', () => {
  it('preserves a straight waterline despite strongly asymmetric land and ocean elevations', () => {
    registerDem('shore-straight', tile(x => x < 32))
    // Samples 31 and 32 straddle x=-50m; original elevation interpolation
    // places the zero contour almost on the land sample instead.
    expect(coastalDemHeight('shore-straight', -50, 0, 0)).toBeCloseTo(0)
    expect(coastalDemHeight('shore-straight', -100, 0, 0)).toBeGreaterThan(0)
    expect(coastalDemHeight('shore-straight', 0, 0, 0)).toBeLessThan(0)
    for (const x of [-1500, 1500])
      expect(coastalDemHeight('shore-straight', x, 0, 0)).toBe(demHeightClamped('shore-straight', x, 0))
  })

  it('rounds a raster corner instead of retaining two perpendicular walls', () => {
    registerDem('shore-corner', tile((x, z) => x < 32 && z < 32))
    expect(coastalDemHeight('shore-corner', -50, -50, 0)).toBeLessThan(0)
    expect(coastalDemHeight('shore-corner', -250, -250, 0)).toBeGreaterThan(0)
    expect(coastalDemHeight('shore-corner', -100, -200, 0))
      .toBeCloseTo(coastalDemHeight('shore-corner', -200, -100, 0)!, 4)
  })

  it('invalidates cached reconstruction when a tile or sea level changes', () => {
    registerDem('shore-cache', tile(x => x < 32, 100))
    expect(coastalDemHeight('shore-cache', -50, 0, 100)).toBeCloseTo(100)
    registerDem('shore-cache', tile(x => x < 40, 100))
    expect(coastalDemHeight('shore-cache', -50, 0, 100)).toBeGreaterThan(100)
    expect(coastalDemHeight('missing-shore', 0, 0, 0)).toBeNull()
  })

  it('does not invent a coast for fully dry or submerged tiles', () => {
    for (const land of [true, false]) {
      registerDem('shore-uniform', tile(() => land))
      expect(coastalDemHeight('shore-uniform', 0, 0, 0)).toBe(land ? 30 : -600)
    }
  })
})
