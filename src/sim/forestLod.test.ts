import { describe, expect, it } from 'vitest'
import { farTreeScale, treeFooting } from './forestLod'
import { forestCanGrow } from '../three/forestGround'

describe('forest LOD and clearing', () => {
  it('preserves local forest throughout formation, clearing only bare or snowy ground', () => {
    expect(forestCanGrow(.6, .02)).toBe(true)
    expect(forestCanGrow(.12, .15)).toBe(true)
    expect(forestCanGrow(.02, 0)).toBe(false)
    expect(forestCanGrow(.4, .6)).toBe(false)
  })

  it('keeps trees on terraces but off walls, narrow rims and diagonal scarps', () => {
    expect(treeFooting(1900,1903,1897,1901,1899,true)).toBe(true)
    expect(treeFooting(1900,1920,1880,1900,1900,false)).toBe(false)
    expect(treeFooting(1900,1891,1891,1900,1900,true)).toBe(false)
    expect(treeFooting(1900,1906,1894,1906,1894,true)).toBe(false)
  })

  it('keeps distant tree cards legible without enlarging the near stand', () => {
    expect(farTreeScale(0)).toBe(1)
    expect(farTreeScale(6000)).toBe(1)
    expect(farTreeScale(10000)).toBeGreaterThan(1)
    expect(farTreeScale(14000)).toBeCloseTo(1.85)
    expect(farTreeScale(40000)).toBeCloseTo(1.85)
  })
})
