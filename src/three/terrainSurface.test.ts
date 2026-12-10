import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { Terrain } from './terrain'
import { TERRAIN_RINGS as RINGS, TERRAIN_SEGMENTS as SEGMENTS, terrainRingRadius } from './terrainLayout'
import { drapeGeometry } from './drape'

describe('radial terrain conformance', () => {
  it('covers the entire overlay and clears the actual mesh, including the angular seam', () => {
    const terrain = Object.create(Terrain.prototype) as Terrain
    const fields = terrain as unknown as { xs: Float32Array; zs: Float32Array; positions: Float32Array }
    const count = (RINGS + 1) * SEGMENTS
    fields.xs = new Float32Array(count)
    fields.zs = new Float32Array(count)
    fields.positions = new Float32Array(count * 3)
    for (let ring = 0; ring <= RINGS; ring++) {
      const r = terrainRingRadius(ring)
      for (let sector = 0; sector < SEGMENTS; sector++) {
        const i = ring * SEGMENTS + sector, a = sector / SEGMENTS * Math.PI * 2
        const x = Math.cos(a) * r, z = Math.sin(a) * r
        fields.xs[i] = x
        fields.zs[i] = z
        fields.positions.set([x, x * 0.2 + Math.sin(z / 120) * 70 + Math.sin(x / 75) * 40, z], i * 3)
      }
    }
    for (const [x, z] of [[700, -35], [-700, -35], [8000, 3000]]) {
      const source = new THREE.BufferGeometry()
      source.setAttribute('position', new THREE.Float32BufferAttribute([x, 0, z, x + 180, 0, z, x, 0, z + 120], 3))
      source.setIndex([0, 2, 1])
      const result = drapeGeometry(source, (a, b, c, d) => terrain.surfaceTriangles(a, b, c, d))
      const p = result.getAttribute('position')
      let area = 0
      for (let i = 0; i < p.count; i += 3) {
        const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3
        const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3
        const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3
        expect(cy).toBeCloseTo(terrain.renderedHeight(cx, cz) + 5, 2)
        area += Math.abs((p.getX(i + 1) - p.getX(i)) * (p.getZ(i + 2) - p.getZ(i)) -
          (p.getZ(i + 1) - p.getZ(i)) * (p.getX(i + 2) - p.getX(i))) / 2
      }
      expect(area).toBeCloseTo(180 * 120 / 2, 0)
      result.dispose()
      source.dispose()
    }
  })
})
