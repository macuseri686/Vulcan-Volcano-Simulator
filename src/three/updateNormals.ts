import * as THREE from 'three'

/** Same area-weighted normals as Three, without per-vertex attribute calls. */
export function updateIndexedNormals(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute
  const p = position.array
  let normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined
  if (!normal) {
    normal = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3)
    geometry.setAttribute('normal', normal)
  }
  const n = normal.array
  n.fill(0)
  const index = geometry.index!.array
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3
    const ux = p[c] - p[b], uy = p[c + 1] - p[b + 1], uz = p[c + 2] - p[b + 2]
    const vx = p[a] - p[b], vy = p[a + 1] - p[b + 1], vz = p[a + 2] - p[b + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    n[a] += x; n[a + 1] += y; n[a + 2] += z
    n[b] += x; n[b + 1] += y; n[b + 2] += z
    n[c] += x; n[c + 1] += y; n[c + 2] += z
  }
  for (let i = 0; i < n.length; i += 3) {
    const scale = 1 / (Math.sqrt(n[i] ** 2 + n[i + 1] ** 2 + n[i + 2] ** 2) || 1)
    n[i] *= scale; n[i + 1] *= scale; n[i + 2] *= scale
  }
  normal.needsUpdate = true
}
