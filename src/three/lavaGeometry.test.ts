import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { drapeGeometry, drapeGeometrySteps, type GroundTriangle } from './drape'

describe('flow geometry', () => {
  it('splits at terrain edges and follows a ridge hidden between the original vertices', () => {
    const source = new THREE.BufferGeometry()
    source.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 26, 0, 0, 0, 0, 26], 3))
    source.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2))
    source.setIndex([0, 2, 1])
    const ground = (x: number) => x <= 13 ? x * 3 : (26 - x) * 3
    const triangles: GroundTriangle[] = []
    for (const [left, right] of [[0, 13], [13, 26]]) {
      const a = new THREE.Vector3(left, ground(left), 0), b = new THREE.Vector3(right, ground(right), 0)
      const c = new THREE.Vector3(left, ground(left), 26), d = new THREE.Vector3(right, ground(right), 26)
      triangles.push([a, c, b], [b, c, d])
    }
    const result = drapeGeometry(source, () => triangles)
    const preparation = drapeGeometrySteps(source, () => triangles)
    let step = preparation.next()
    expect(step.done).toBe(false)
    while (!step.done) step = preparation.next()
    const incremental = step.value
    for (const name of Object.keys(result.attributes))
      expect(incremental.getAttribute(name).array).toEqual(result.getAttribute(name).array)
    incremental.dispose()
    const p = result.getAttribute('position'), uv = result.getAttribute('uv')
    expect(p.count).toBeGreaterThan(3)
    for (let i = 0; i < p.count; i++) {
      expect(p.getY(i)).toBeCloseTo(ground(p.getX(i)) + 5)
      expect(uv.getX(i)).toBeCloseTo(p.getX(i) / 26)
      expect(uv.getY(i)).toBeCloseTo(p.getZ(i) / 26)
    }
    for (let i = 0; i < p.count; i += 3) {
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3
      const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3
      expect(y).toBeCloseTo(ground(x) + 5)
    }
    result.dispose()
    source.dispose()
  })
})
