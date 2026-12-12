import { expect, it } from 'vitest'
import { createTsunamiGeometry } from './tsunamiGeometry'

it('resolves the full displaced train with an upward-facing moving grid', () => {
  const g = createTsunamiGeometry()
  const p = g.getAttribute('position')
  expect(p.count).toBe(97*769)
  expect(p.getY(0)).toBe(-5)
  expect(p.getY(p.count-1)).toBe(3)
  expect(g.getAttribute('aWaveSpacing').getX(0)).toBeLessThan(60)
  const index = g.index!
  const a = index.getX(0), b = index.getX(1), c = index.getX(2)
  // At angle zero, increasing angle runs +Z and increasing radius runs +X.
  expect(p.getZ(b)-p.getZ(a)).toBeGreaterThan(0)
  expect(p.getY(c)-p.getY(a)).toBeGreaterThan(0)
  g.dispose()
})
