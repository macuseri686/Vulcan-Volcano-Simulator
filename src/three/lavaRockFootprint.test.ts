import { describe, expect, it } from 'vitest'
import { LavaRockFootprint } from './lavaRockFootprint'

describe('world-space permanent lava stone', () => {
  it('has the same border regardless of the terrain triangle diagonal', () => {
    const a = new LavaRockFootprint(64), b = new LavaRockFootprint(64)
    a.clear(100); b.clear(100)
    a.stampTriangle(-60, -60, 60, -60, 60, 60)
    a.stampTriangle(-60, -60, 60, 60, -60, 60)
    b.stampTriangle(-60, -60, 60, -60, -60, 60)
    b.stampTriangle(60, -60, 60, 60, -60, 60)
    expect(a.data).toEqual(b.data)
    expect(a.data.some(v => v === 255)).toBe(true)
    expect(a.data[0]).toBe(0)
    a.dispose(); b.dispose()
  })

  it('retains smooth lava-edge coverage and never fades an existing deposit', () => {
    const mask = new LavaRockFootprint(64)
    mask.clear(100)
    mask.stampTriangle(-70, -70, 70, -70, 0, 70, 1, .5, 0)
    expect(mask.data.some(v => v > 0 && v < 255)).toBe(true)
    const previous = mask.data.slice()
    mask.stampTriangle(-70, -70, 70, -70, 0, 70, .2, .2, 0)
    expect(mask.data).toEqual(previous)
    mask.clear()
    expect(mask.data.every(v => v === 0)).toBe(true)
    mask.dispose()
  })

  it('paints a local soft snowmelt halo without affecting distant ground', () => {
    const heat = new LavaRockFootprint(128)
    heat.clear(1000)
    heat.stampDisc(0, 0, 150)
    const center = 64 * 128 + 64
    expect(heat.data[center]).toBeGreaterThan(240)
    expect(heat.data[center + 6]).toBeGreaterThan(0)
    expect(heat.data[center + 6]).toBeLessThan(240)
    expect(heat.data[center + 20]).toBe(0)
    heat.dispose()
  })
})
