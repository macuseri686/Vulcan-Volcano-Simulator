import { describe, expect, it } from 'vitest'
import { farTreeScale, useFarForest } from './forestLod'
import { forestCanGrow } from '../three/forestGround'

describe('forest LOD and clearing', () => {
  it('preserves local forest throughout formation, clearing only bare or snowy ground', () => {
    expect(forestCanGrow(.6, .02)).toBe(true)
    expect(forestCanGrow(.12, .15)).toBe(true)
    expect(forestCanGrow(.02, 0)).toBe(false)
    expect(forestCanGrow(.4, .6)).toBe(false)
  })

  it('changes to the far representation only beyond the LOD distance', () => {
    expect(useFarForest(6000 ** 2)).toBe(false)
    expect(useFarForest(6001 ** 2)).toBe(true)
  })

  it('keeps distant tree cards legible without enlarging the near stand', () => {
    expect(farTreeScale(0)).toBe(1)
    expect(farTreeScale(6000)).toBe(1)
    expect(farTreeScale(10000)).toBeGreaterThan(1)
    expect(farTreeScale(14000)).toBeCloseTo(1.85)
    expect(farTreeScale(40000)).toBeCloseTo(1.85)
  })
})
