import * as THREE from 'three'
import { clamp, smoothstep } from '../lib/noise'

const SECTORS = 64
const WALL_RINGS = 32
const CAP_RINGS = 20

/** Shared irregular outline for the empty rock cavity and the filled body. */
export function chamberRadius(angle: number, y: number) {
  return 1 + 0.12 * Math.sin(angle * 3 + y * 1.7) +
    0.055 * Math.cos(angle * 5 - y * 2.3) + 0.035 * Math.sin(y * 7 + angle)
}

export function chamberFill(progress: number) {
  return -0.90 + smoothstep(0.025, 0.84, clamp(progress, 0, 1)) * 1.76
}

/** Moving domes and ripples, not just scrolling colour on a flat cap. */
export function chamberHeave(x: number, z: number, time: number) {
  const r2 = x * x + z * z
  const edge = Math.max(0, 1 - r2)
  if (edge === 0) return 0
  let h = 0.018 * Math.sin(x * 8 + time * 1.9) * Math.cos(z * 7 - time * 1.3) +
    0.012 * Math.sin((x + z) * 13 - time * 2.2)
  for (let i = 0; i < 7; i++) {
    const angle = i * 2.39996 + time * (0.13 + i * 0.009)
    const radius = 0.22 + 0.36 * (0.5 + 0.5 * Math.sin(time * 0.21 + i * 1.7))
    const dx = x - Math.cos(angle) * radius, dz = z - Math.sin(angle) * radius
    const life = (time * (0.30 + i * 0.013) + i * 0.371) % 1
    const pulse = Math.sin(life * Math.PI) ** 4
    h += pulse * 0.12 * Math.exp(-(dx * dx + dz * dz) / 0.025)
  }
  return h * edge
}

/**
 * Closed liquid volume: curved floor/walls plus a connected, subdivided
 * free surface. Its floor stays fixed while magma rises inside the cavity.
 */
export function chamberBodyGeometry() {
  const vertices = (WALL_RINGS + CAP_RINGS + 1) * (SECTORS + 1)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage))
  const uv = new Float32Array(vertices * 2)
  const surface = new Float32Array(vertices)
  const indices: number[] = []
  for (let ring = 0; ring <= WALL_RINGS + CAP_RINGS; ring++) {
    for (let sector = 0; sector <= SECTORS; sector++) {
      const i = ring * (SECTORS + 1) + sector
      uv[i * 2] = sector / SECTORS
      uv[i * 2 + 1] = ring <= WALL_RINGS ? ring / WALL_RINGS : (ring - WALL_RINGS) / CAP_RINGS
      surface[i] = ring <= WALL_RINGS ? 0 : 1
      if (ring < WALL_RINGS + CAP_RINGS && sector < SECTORS) {
        const next = i + SECTORS + 1
        indices.push(i, next, i + 1, i + 1, next, next + 1)
      }
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geometry.setAttribute('aSurface', new THREE.BufferAttribute(surface, 1))
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(new Float32Array(vertices), 1))
  geometry.setIndex(indices)
  updateChamberBody(geometry, chamberFill(0), 0)
  return geometry
}

export function updateChamberBody(geometry: THREE.BufferGeometry, fill: number, time: number) {
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const p = positions.array as Float32Array
  const uv = geometry.getAttribute('uv').array
  const surface = geometry.getAttribute('aSurface').array
  const fillRadius = Math.sqrt(Math.max(0, 1 - fill * fill))
  for (let i = 0; i < positions.count; i++) {
    const angle = uv[i * 2] * Math.PI * 2
    const v = uv[i * 2 + 1]
    const cap = surface[i] > 0
    const y = cap ? fill : -1 + (fill + 1) * v
    const radial = cap ? 1 - v : 1
    const radius = (cap ? fillRadius : Math.sqrt(Math.max(0, 1 - y * y))) * chamberRadius(angle, y) * radial
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius
    p[i * 3] = x
    p[i * 3 + 1] = y + (cap ? chamberHeave(Math.cos(angle) * radial, Math.sin(angle) * radial, time) : 0)
    p[i * 3 + 2] = z * 0.88
  }
  positions.needsUpdate = true
}

export function chamberCavityGeometry() {
  const geometry = new THREE.SphereGeometry(1, 64, 40)
  const p = geometry.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const radius = chamberRadius(Math.atan2(z, x), y)
    p.setXYZ(i, x * radius, y, z * radius * 0.88)
  }
  geometry.computeVertexNormals()
  return geometry
}

/** A prebuilt, bent fracture path with varying bore, not a straight cylinder. */
export function magmaConduitGeometry(feeder = false) {
  const points = feeder
    ? [[-0.25, 0, 0.12], [-0.16, 0.3, -0.1], [0.09, 0.66, 0.05], [0, 1, 0]]
    : [[0.10, 0, -0.06], [-0.12, 0.18, 0.10], [0.13, 0.4, 0.12],
      [-0.08, 0.62, -0.10], [0.045, 0.82, 0.03], [0, 1, 0]]
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)))
  const geometry = new THREE.TubeGeometry(curve, 80, feeder ? 0.07 : 0.055, 14, false)
  const p = geometry.getAttribute('position'), uv = geometry.getAttribute('uv')
  const along = new Float32Array(p.count)
  for (let i = 0; i < p.count; i++) {
    const t = uv.getX(i), centre = curve.getPointAt(t)
    const bore = 0.82 + 0.17 * Math.sin(t * 23 + 0.6) + 0.12 * Math.cos(t * 41)
    p.setXYZ(i, centre.x + (p.getX(i) - centre.x) * bore,
      centre.y + (p.getY(i) - centre.y) * bore, centre.z + (p.getZ(i) - centre.z) * bore)
    along[i] = t
  }
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 1))
  geometry.computeVertexNormals()
  return geometry
}
