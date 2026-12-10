import * as THREE from 'three'

type Vertex = number[]
export type GroundTriangle = [THREE.Vector3, THREE.Vector3, THREE.Vector3]

/** Split an overlay at every ground triangle edge, rather than bridging terrain ridges. */
export function drapeGeometry(
  source: THREE.BufferGeometry,
  triangles: (minX: number, minZ: number, maxX: number, maxZ: number) => GroundTriangle[],
  clearance = 5,
) {
  const steps = drapeGeometrySteps(source, triangles, clearance)
  let next = steps.next()
  while (!next.done) next = steps.next()
  return next.value
}

export function* drapeGeometrySteps(
  source: THREE.BufferGeometry,
  triangles: (minX: number, minZ: number, maxX: number, maxZ: number) => Iterable<GroundTriangle>,
  clearance = 5,
): Generator<void, THREE.BufferGeometry> {
  const names = Object.keys(source.attributes)
  const sizes = names.map(name => source.getAttribute(name).itemSize)
  const offsets = sizes.map((_, i) => sizes.slice(0, i).reduce((a, b) => a + b, 0))
  const floorIndex = names.indexOf('aFloor')
  const output = names.map(() => [] as number[])
  const index = source.index!
  const position = source.getAttribute('position')
  const vertex = (id: number) => names.flatMap((name, i) =>
    Array.from({ length: sizes[i] }, (_, axis) => source.getAttribute(name).getComponent(id, axis)))
  const cross = (a: THREE.Vector3, b: THREE.Vector3, x: number, z: number) =>
    (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x)
  for (let i = 0; i < index.count; i += 3) {
    if (i % 48 === 0) yield
    const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
    const xs = ids.map(id => position.getX(id)), zs = ids.map(id => position.getZ(id))
    const original = ids.map(vertex)
    if (Math.abs((xs[1] - xs[0]) * (zs[2] - zs[0]) - (zs[1] - zs[0]) * (xs[2] - xs[0])) < 1e-8) continue
    for (const ground of triangles(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs))) {
      const [a, b, c] = ground
      const area = cross(a, b, c.x, c.z)
      if (Math.abs(area) < 1e-8) continue
      const sign = Math.sign(area)
      let polygon = original
      for (let edge = 0; edge < 3 && polygon.length; edge++) {
        const start = ground[edge], end = ground[(edge + 1) % 3]
        const clipped: Vertex[] = []
        for (let k = 0; k < polygon.length; k++) {
          const p = polygon[k], q = polygon[(k + 1) % polygon.length]
          const dp = cross(start, end, p[0], p[2]) * sign
          const dq = cross(start, end, q[0], q[2]) * sign
          if (dp >= -1e-7) clipped.push(p)
          if ((dp >= 0) !== (dq >= 0)) {
            const t = dp / (dp - dq)
            clipped.push(p.map((v, axis) => v + (q[axis] - v) * t))
          }
        }
        polygon = clipped
      }
      for (let k = 1; k < polygon.length - 1; k++) {
        const [p, q, r] = [polygon[0], polygon[k], polygon[k + 1]]
        if (Math.abs((q[0] - p[0]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[0] - p[0])) < 1e-8) continue
        for (const v of [polygon[0], polygon[k], polygon[k + 1]]) {
          const wa = cross(b, c, v[0], v[2]) / area
          const wb = cross(c, a, v[0], v[2]) / area
          const groundY = wa * a.y + wb * b.y + (1 - wa - wb) * c.y
          const copy = [...v]
          copy[1] = Math.max(floorIndex < 0 ? -Infinity : copy[offsets[floorIndex]], groundY + clearance)
          names.forEach((_, attribute) => {
            output[attribute].push(...copy.slice(offsets[attribute], offsets[attribute] + sizes[attribute]))
          })
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  names.forEach((name, i) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(output[i], sizes[i])))
  geometry.computeVertexNormals()
  return geometry
}
