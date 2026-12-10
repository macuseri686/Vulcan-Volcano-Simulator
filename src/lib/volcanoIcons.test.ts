import { describe, expect, it } from 'vitest'
import { VOLCANO_TYPES } from '../sim/data'
import { volcanoIconPath } from './volcanoIcons'

describe('legible volcano selector glyphs', () => {
  it('preserves eight distinct, finite glyphs with a substantial vertical extent', () => {
    const paths = VOLCANO_TYPES.map(volcanoIconPath)
    expect(new Set(paths).size).toBe(8)
    for (const path of paths) {
      expect(path).not.toMatch(/NaN|Infinity/)
      const pairs = [...path.matchAll(/[ML]([.\d]+)[ ,]([.\d]+)/g)]
      const ys = pairs.map(pair => Number(pair[2]))
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.6)
    }
  })
})
