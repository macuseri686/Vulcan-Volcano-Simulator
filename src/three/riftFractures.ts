import * as THREE from 'three'
import { fissureTrace, WORLD_RADIUS } from '../sim/terrainMath'
import type { Terrain } from './terrain'
import type { EnvironmentDef } from '../sim/data'
import { landCoverAt } from '../sim/landcover'

/** Narrow segmented fault traces draped over the full-resolution terrain. */
export class RiftFractures {
  readonly group = new THREE.Group()
  private readonly material = new THREE.MeshBasicMaterial({
    color: 0x302b26,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  constructor(private terrain: Terrain) {}

  build(env: EnvironmentDef) {
    this.clear()
    const positions: number[] = []
    const indices: number[] = []
    const limit = WORLD_RADIUS * 0.94
    for (let line = -2; line <= 2; line++) {
      const offset = line * 1650
      let previous = -1
      for (let z = -limit; z <= limit; z += 140) {
        // Discontinuous, en-echelon faults rather than five ruler-straight
        // lines. The principal fissure remains nearly continuous.
        const gap = line !== 0 && Math.sin(z * 0.00075 + line * 2.4) > 0.72
        if (gap) { previous = -1; continue }
        const x = fissureTrace(z) + offset + Math.sin(z * 0.0013 + line) * 65
        // Submerged faults should not be painted as dry cracks on top of a lake.
        if (landCoverAt(env.id, x, z) === 80) { previous = -1; continue }
        const half = (line === 0 ? 22 : 9) * (0.65 + 0.35 * Math.sin(z * 0.002 + line * 3) ** 2)
        const v = positions.length / 3
        for (const side of [-1, 1]) {
          const px = x + side * half
          positions.push(px, this.terrain.renderedHeight(px, z) + 4, z)
        }
        if (previous >= 0) indices.push(previous, previous + 1, v, previous + 1, v + 1, v)
        previous = v
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setIndex(indices)
    const mesh = new THREE.Mesh(geometry, this.material)
    mesh.frustumCulled = false
    this.group.add(mesh)
  }

  clear() {
    for (const child of [...this.group.children]) {
      this.group.remove(child)
      if (child instanceof THREE.Mesh) child.geometry.dispose()
    }
  }

  dispose() {
    this.clear()
    this.material.dispose()
  }
}
