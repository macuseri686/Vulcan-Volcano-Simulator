import * as THREE from 'three'
import type { GroundTriangle } from './drape'

/** Closed chunks whose top is the old terrain and bottom is the excavated bed. */
export function excavatedChunks(
  triangles: GroundTriangle[],
  depth: (x: number, z: number) => number,
  cellSize: number,
) {
  return [...excavatedChunkSteps(triangles, depth, cellSize)].filter(chunk => chunk !== null)
}

/** Yield between small batches so preparation never monopolises a frame. */
export function* excavatedChunkSteps(
  triangles: Iterable<GroundTriangle>,
  depth: (x: number, z: number) => number,
  cellSize: number,
) {
  const groups = new Map<string, { top: GroundTriangle; bottom: GroundTriangle }[]>()
  let processed = 0
  for (const triangle of triangles) {
    if (++processed % 64 === 0) yield null
    const depths = triangle.map(p => depth(p.x, p.z))
    const maxDepth = Math.max(...depths)
    if (maxDepth < 0.1) continue
    const x = triangle.reduce((s, p) => s + p.x, 0) / 3
    const z = triangle.reduce((s, p) => s + p.z, 0) / 3
    // Fracture vertically too: ejecting a whole deep column reads as a thin
    // slab, not a rock. These layers still partition exactly the removed bed.
    const layers = Math.ceil(maxDepth / cellSize)
    for (let layer = 0; layer < layers; layer++) {
      const key = `${Math.floor(x / cellSize)},${Math.floor(z / cellSize)},${layer}`
      const surface = (offset: number) => triangle.map((p, i) =>
        new THREE.Vector3(p.x, p.y - Math.min(depths[i], offset), p.z)) as GroundTriangle
      const group = groups.get(key) ?? []
      group.push({ top: surface(layer * cellSize), bottom: surface((layer + 1) * cellSize) })
      groups.set(key, group)
    }
  }
  for (const triangles of groups.values()) {
    const positions: number[] = []
    const edges = new Map<string, [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]>()
    const key = (p: THREE.Vector3) => `${p.x},${p.z}`
    const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) =>
      positions.push(...a.toArray(), ...b.toArray(), ...c.toArray())
    for (const { top: [a, b, c], bottom: [ba, bb, bc] } of triangles) {
      if (++processed % 64 === 0) yield null
      face(a, b, c)
      face(bc, bb, ba)
      for (const [p, q, bp, bq] of [[a, b, ba, bb], [b, c, bb, bc], [c, a, bc, ba]]) {
        const edge = [key(p), key(q)].sort().join('|')
        if (edges.has(edge)) edges.delete(edge)
        else edges.set(edge, [p, q, bp, bq])
      }
    }
    for (const [a, b, ba, bb] of edges.values()) {
      face(a, ba, b)
      face(b, ba, bb)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.computeVertexNormals()
    geometry.computeBoundingBox()
    const centre = geometry.boundingBox!.getCenter(new THREE.Vector3())
    geometry.translate(-centre.x, -centre.y, -centre.z)
    yield { geometry, centre }
  }
}
