import { describe, expect, it } from 'vitest'
import { Terrain } from './terrain'

/**
 * The precomputed blast field must produce exactly the same survey grid as
 * driving setBlastDamage's general path frame by frame. scarHeight factors as
 * spatial(x, z) * g(damage); these mocks use a flat spatial term of -100 and
 * the real per-type damage response g.
 */
function mockBlastTerrain(typeId: string) {
  const response = (d: number) =>
    typeId === 'strato' ? Math.min(1, d / 0.2)
      : typeId === 'caldera' ? Math.min(1, d / 0.4)
        : d
  const terrain: any = Object.assign(Object.create(Terrain.prototype), {
    grid: new Float32Array(256 * 256).fill(1000),
    gridDamage: 0,
    blastDamage: 0,
    built: false,
    uniforms: {},
    revisionCount: 0,
    blastField: null,
    ventCut: null,
    type: typeId === 'caldera'
      ? { id: 'caldera', camera: { azimuth: 0 }, profile: { crater: 500, height: 1000, radius: 1000 } }
      : { id: typeId, profile: { crater: 500, height: 800, radius: 1000 } },
    edifice: [0, 1, 2],
    positions: new Float32Array(9),
    xs: new Float32Array(3),
    zs: new Float32Array(3),
  })
  terrain.scarHeight = (_x: number, _z: number, damage?: number) =>
    -100 * response(damage ?? terrain.blastDamage)
  return terrain
}

describe('precomputed blast field', () => {
  it.each(['strato', 'caldera', 'cinder'] as const)('%s: fast path matches the incremental general path', typeId => {
    const terrain = mockBlastTerrain(typeId)
    const target = typeId === 'cinder' ? 0.6 : 0.8
    terrain.prepareBlastField(target)
    const center = 128 * 256 + 128
    const steps = [0.1, 0.3, target, 0.05, 0]
    let expected = 1000
    let previous = 0
    for (const amount of steps) {
      terrain.setBlastDamage(amount)
      // General-path truth: grid += scar(amount) - scar(previous)
      const response = (d: number) =>
        typeId === 'strato' ? Math.min(1, d / 0.2)
          : typeId === 'caldera' ? Math.min(1, d / 0.4)
            : d
      expected += -100 * response(amount) - (-100 * response(previous))
      previous = amount
      expect(terrain.grid[center]).toBeCloseTo(expected, 4)
    }
  })

  it('falls back to the general path for amounts outside the prepared range', () => {
    const terrain = mockBlastTerrain('cinder')
    terrain.prepareBlastField(0.6)
    terrain.setBlastDamage(0.9)
    expect(terrain.grid[128 * 256 + 128]).toBeCloseTo(910, 4)
    terrain.setBlastDamage(0)
    expect(terrain.grid[128 * 256 + 128]).toBeCloseTo(1000, 4)
  })

  it('invalidates the prepared field when the terrain rebuilds', () => {
    const terrain = mockBlastTerrain('cinder')
    terrain.prepareBlastField(0.6)
    terrain.revisionCount++
    terrain.setBlastDamage(0.3)
    expect(terrain.grid[128 * 256 + 128]).toBeCloseTo(970, 4)
  })

  it('re-prepares when the target damage changes', () => {
    const terrain = mockBlastTerrain('strato')
    terrain.prepareBlastField(0.6)
    terrain.setBlastDamage(0.3)
    expect(terrain.grid[128 * 256 + 128]).toBeCloseTo(900, 4)
    terrain.prepareBlastField(0.1)
    terrain.setBlastDamage(0.1)
    expect(terrain.grid[128 * 256 + 128]).toBeCloseTo(950, 4)
  })
})
