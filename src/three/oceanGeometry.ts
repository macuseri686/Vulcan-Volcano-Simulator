import * as THREE from 'three'

/**
 * Camera-centred radial ocean grid: fine enough for displaced waves nearby,
 * with progressively larger cells toward the horizon.
 */
export function oceanRingRadius(ring: number, rings: number, radius: number) {
  const nearRings = Math.max(1, Math.floor(rings * .625))
  const nearRadius = Math.min(1600, radius * .02)
  if (ring <= nearRings) return nearRadius * (ring / nearRings) ** 1.4
  return nearRadius + (radius - nearRadius) * ((ring - nearRings) / (rings - nearRings)) ** 2.2
}

export function createOceanGeometry(rings = 256, segments = 384, radius = 90000) {
  const positions: number[] = [0, 0, 0]
  const spacing: number[] = [0]
  const indices: number[] = []
  for (let ring = 1; ring <= rings; ring++) {
    const r = oceanRingRadius(ring, rings, radius)
    const inner = oceanRingRadius(ring - 1, rings, radius)
    const cellSize = Math.max(r - inner, r * Math.PI * 2 / segments)
    for (let j = 0; j < segments; j++) {
      const angle = j * Math.PI * 2 / segments
      positions.push(Math.cos(angle) * r, 0, Math.sin(angle) * r)
      spacing.push(cellSize)
    }
  }
  for (let j = 0; j < segments; j++) indices.push(0, 1 + (j + 1) % segments, 1 + j)
  for (let ring = 2; ring <= rings; ring++) {
    const inner = 1 + (ring - 2) * segments
    const outer = 1 + (ring - 1) * segments
    for (let j = 0; j < segments; j++) {
      const next = (j + 1) % segments
      indices.push(inner + j, outer + next, outer + j, inner + j, inner + next, outer + next)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aWaveSpacing', new THREE.Float32BufferAttribute(spacing, 1))
  geometry.setIndex(indices)
  return geometry
}
