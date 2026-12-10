import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { MagmaInterior, magmaHeightOpacity } from './magmaInterior'
import { TYPE_BY_ID } from '../sim/data'
import { FORMATION_SECONDS } from '../sim/timing'

describe('formation interior', () => {
  it('fades the upper magma while retaining the lower reservoir silhouette at every fill level', () => {
    for (const top of [-.85, 0, .86]) {
      expect(magmaHeightOpacity(-1, -1, top)).toBe(1)
      expect(magmaHeightOpacity(top, -1, top)).toBeCloseTo(.12)
      expect(magmaHeightOpacity((-1 + top) / 2, -1, top)).toBeLessThan(1)
      expect(magmaHeightOpacity((-1 + top) / 2, -1, top)).toBeGreaterThan(.12)
    }
    const interior = new MagmaInterior(new THREE.Scene())
    interior.update(TYPE_BY_ID.strato, 1400, 2600, .3, 2, .3)
    const body = interior.group.children[2] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    expect(body.material.uniforms.uBottom.value).toBe(-1)
    expect(body.material.uniforms.uTop.value).toBeLessThan(0)
    expect(body.material.fragmentShader).toContain('uOpacity*topFade')
    interior.dispose()
  })
  it('fills a fixed 3D cavity from below, then hides the X-ray', () => {
    expect(FORMATION_SECONDS).toBeGreaterThanOrEqual(15)
    const scene = new THREE.Scene()
    const interior = new MagmaInterior(scene)
    expect(interior.group.visible).toBe(false)
    interior.update(TYPE_BY_ID.strato, 1400, 2600, 0.15, 2)
    const chamber = interior.group.children[2] as THREE.Mesh
    const start = chamber.scale.clone()
    chamber.geometry.computeBoundingBox()
    const initialTop = chamber.geometry.boundingBox!.max.y
    expect(interior.group.visible).toBe(true)
    expect(chamber.position.y).toBeLessThan(1400)
    interior.update(TYPE_BY_ID.strato, 1400, 3700, 0.75, 13)
    expect(chamber.scale).toEqual(start)
    chamber.geometry.computeBoundingBox()
    expect(chamber.geometry.boundingBox!.max.y).toBeGreaterThan(initialTop + 0.8)
    expect(chamber.geometry.boundingBox!.min.y).toBeCloseTo(-1)
    expect((chamber.material as THREE.ShaderMaterial).depthTest).toBe(false)
    expect(interior.group.children).toHaveLength(4) // Cavity, feeder, liquid body, conduit; no sill planes.
    interior.update(TYPE_BY_ID.strato, 1400, 3700, 1, 18)
    expect(interior.group.visible).toBe(false)
    interior.dispose()
    expect(scene.children).toHaveLength(0)
  })
})
