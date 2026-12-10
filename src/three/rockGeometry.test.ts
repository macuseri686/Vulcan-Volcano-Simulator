import { describe, expect, it } from 'vitest'
import { rockGeometry } from './rockGeometry'

describe('rock geometry', () => {
  it('uses a welded detailed surface with finite smooth normals and irregular radii', () => {
    const geometry = rockGeometry(42)
    const p = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    expect(p.count).toBeGreaterThan(100)
    expect(geometry.index).not.toBeNull()
    const radii = []
    for (let i = 0; i < p.count; i++) {
      radii.push(Math.hypot(p.getX(i), p.getY(i), p.getZ(i)))
      expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1)
    }
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.1)
    geometry.dispose()
  })
})
