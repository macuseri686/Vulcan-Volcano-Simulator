import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { excavatedChunks } from './excavation'
import { Terrain } from './terrain'
import { TYPE_BY_ID } from '../sim/data'
import { makeVentExcavation } from './ventExcavation'

describe('terrain excavation', () => {
  it('makes closed fragments with the same volume as the removed terrain', () => {
    const a = new THREE.Vector3(0, 100, 0), b = new THREE.Vector3(0, 100, 10)
    const c = new THREE.Vector3(10, 100, 10), d = new THREE.Vector3(10, 100, 0)
    const chunks = excavatedChunks([[a, b, c], [a, c, d]], () => 30, 100)
    expect(chunks).toHaveLength(1)
    const { geometry, centre } = chunks[0]
    const p = geometry.getAttribute('position')
    let volume = 0
    const point = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i).add(centre)
    const edges = new Map<string, number>()
    for (let i = 0; i < p.count; i += 3) {
      const vertices = [point(i), point(i + 1), point(i + 2)]
      volume += vertices[0].dot(new THREE.Vector3().crossVectors(vertices[1], vertices[2])) / 6
      for (let j = 0; j < 3; j++) {
        const key = [vertices[j].toArray().join(','), vertices[(j + 1) % 3].toArray().join(',')].sort().join('|')
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
    }
    expect(Math.abs(volume)).toBeCloseTo(3000, 5)
    for (const count of edges.values()) expect(count).toBe(2)
    geometry.dispose()
  })

  it('opens a substantial vent without moving the approved surveyed rim', () => {
    const terrain = Object.create(Terrain.prototype) as Terrain
    Object.assign(terrain, {
      type: TYPE_BY_ID.strato, blastDamage: 0,
      ventCut: makeVentExcavation(470, (x, z) => 1000 + 200 * Math.exp(-(x * x + z * z) / 100000)),
    })
    expect(terrain.removedDepth(0, 0, 0.5)).toBeGreaterThan(120)
    expect(terrain.removedDepth(470, 0, 0.5)).toBe(0)
    expect(terrain.removedDepth(0, 470, 0.5)).toBe(0)
  })
})
