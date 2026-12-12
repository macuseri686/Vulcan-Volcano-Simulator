import * as THREE from 'three'
import { TSUNAMI_PROFILE } from '../sim/tsunamiProfile'

/** Moving wave-local grid: never relies on the coarse horizon ocean rings. */
export function createTsunamiGeometry(bands = 96, segments = 768) {
  const positions: number[] = [], spacing: number[] = [], indices: number[] = []
  for (let i = 0; i <= bands; i++) {
    const q = -5 + i / bands * 8
    for (let j = 0; j <= segments; j++) {
      const a = j / segments * Math.PI * 2
      positions.push(Math.cos(a),q,Math.sin(a))
      spacing.push(TSUNAMI_PROFILE.width * 8 / bands)
      if (i < bands && j < segments) {
        const k = i*(segments+1)+j, n = k+segments+1
        indices.push(k,k+1,n,n,k+1,n+1)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
  geometry.setAttribute('aWaveSpacing',new THREE.Float32BufferAttribute(spacing,1))
  geometry.setIndex(indices)
  return geometry
}
