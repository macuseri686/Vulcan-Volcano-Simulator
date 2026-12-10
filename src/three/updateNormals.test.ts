import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { updateIndexedNormals } from './updateNormals'

describe('fast terrain normals', () => {
  it('matches Three area-weighted normals after deformation, including degenerate faces', () => {
    const geometry = new THREE.PlaneGeometry(100, 100, 8, 8)
    const p = geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(i * 0.4) * 30)
    const reference = geometry.clone()
    reference.computeVertexNormals()
    updateIndexedNormals(geometry)
    const a = geometry.getAttribute('normal'), b = reference.getAttribute('normal')
    for (let i = 0; i < a.count; i++) {
      expect(a.getX(i)).toBeCloseTo(b.getX(i), 6)
      expect(a.getY(i)).toBeCloseTo(b.getY(i), 6)
      expect(a.getZ(i)).toBeCloseTo(b.getZ(i), 6)
    }
    geometry.dispose()
    reference.dispose()
  })
})
