import { describe, expect, it } from 'vitest'
import { frostPattern } from './frostPattern'

describe('organic frost dendrites', () => {
  it('is deterministic without repeating one identical crystal', () => {
    const a = frostPattern(400, 300), b = frostPattern(400, 300)
    const lengths = new Set<number>()
    for (let i = 0; i < 80; i++) {
      const next = a.next()
      expect(next).toEqual(b.next())
      if (!next.done) {
        const points = next.value.points
        lengths.add(Math.round(Math.hypot(
          points[points.length - 1].x - points[0].x,
          points[points.length - 1].y - points[0].y,
        ) * 10))
      }
    }
    expect(lengths.size).toBeGreaterThan(20)
    a.return(undefined); b.return(undefined)
  })

  it('terminates with finite, multi-scale branches on every screen edge', () => {
    let count = 0
    let valid = true
    const widths = new Set<number>()
    const roots = new Set<string>()
    for (const branch of frostPattern(400, 300)) {
      count++
      widths.add(branch.width)
      const p = branch.points[0]
      if (Math.abs(p.x) < 0.01) roots.add('left')
      if (Math.abs(p.x - 400) < 0.01) roots.add('right')
      if (Math.abs(p.y) < 0.01) roots.add('top')
      if (Math.abs(p.y - 300) < 0.01) roots.add('bottom')
      valid &&= branch.points.every(p => Number.isFinite(p.x + p.y)) &&
        branch.opacity > 0 && branch.opacity <= 1
    }
    expect(count).toBeGreaterThan(1000)
    expect(valid).toBe(true)
    expect(count).toBeLessThan(200000)
    expect(widths.size).toBeGreaterThan(3)
    expect(roots.size).toBe(4)
  })

  it('adds growth at instrument edges without changing the viewport crystals', () => {
    const panels = [{ left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 }]
    const plain = frostPattern(400, 300)
    const framed = frostPattern(400, 300, panels)
    let count = 0
    let next = plain.next()
    while (!next.done) {
      const other = framed.next()
      if (count++ < 100) expect(other).toEqual(next)
      next = plain.next()
    }
    expect(framed.next().done).toBe(false)
    framed.return(undefined)
  })
})
