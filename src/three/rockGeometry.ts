import * as THREE from 'three'
import { fbm2 } from '../lib/noise'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

/** Welded, irregular basalt: rounded fracture edges without a regular-polyhedron silhouette. */
export function rockGeometry(seed: number, detail = 3) {
  const source = new THREE.IcosahedronGeometry(1, detail)
  source.deleteAttribute('normal')
  source.deleteAttribute('uv')
  const geometry = mergeVertices(source)
  source.dispose()
  const p = geometry.getAttribute('position')
  const colors = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const coarse = fbm2(x * 2.1 + z * 0.7, y * 2.4 - z, 3, 2.03, 0.5, seed)
    const fine = fbm2(x * 11 + z * 3, y * 13 + z * 7, 2, 2, 0.5, seed + 19)
    const radius = 0.78 + coarse * 0.38 + (fine - 0.5) * 0.075
    p.setXYZ(i, x * radius, y * radius, z * radius)
    const shade = 0.66 + coarse * 0.24 + fine * 0.16
    colors.set([shade, shade * 0.97, shade * 0.94], i * 3)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}
