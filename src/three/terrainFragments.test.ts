import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { TerrainFragments } from './terrainFragments'
import type { Terrain } from './terrain'

describe('summit ejecta', () => {
  it('prepares in batches without revealing or rebuilding chunks on the blast frame', () => {
    const scene = new THREE.Scene()
    const triangle = [
      new THREE.Vector3(5, 1000, 5), new THREE.Vector3(5, 1000, 20), new THREE.Vector3(20, 1010, 5),
    ]
    const triangles = vi.fn(() => Array.from({ length: 256 }, () => triangle))
    const terrain = {
      excavationRadius: 100, removedDepth: () => 30, iterateSurfaceTriangles: triangles,
    } as unknown as Terrain
    const ejecta = new TerrainFragments(scene)
    ejecta.prepare(terrain, 0.5)
    expect(ejecta.ready).toBe(false)
    ejecta.prepareStep(0)
    expect(ejecta.ready).toBe(false)
    while (!ejecta.ready) ejecta.prepareStep(0)
    expect(scene.children.length).toBeGreaterThan(0)
    expect(scene.children.every(mesh => !mesh.visible)).toBe(true)
    const geometry = (scene.children[0] as THREE.Mesh).geometry
    ejecta.start(terrain, 0.5)
    expect(triangles).toHaveBeenCalledTimes(1)
    expect((scene.children[0] as THREE.Mesh).geometry).toBe(geometry)
    expect(scene.children.every(mesh => mesh.visible)).toBe(true)
    ejecta.dispose()
    expect(scene.children).toHaveLength(0)
    expect(ejecta.ready).toBe(false)
  })
  it('launches the removed terrain volume and removes it after the opening burst', () => {
    const scene = new THREE.Scene()
    const terrain = {
      excavationRadius: 100,
      removedDepth: () => 30,
      iterateSurfaceTriangles: () => [[
        new THREE.Vector3(5, 1000, 5), new THREE.Vector3(5, 1000, 20), new THREE.Vector3(20, 1010, 5),
      ]],
    } as unknown as Terrain
    const ejecta = new TerrainFragments(scene)
    ejecta.start(terrain, 0.5)
    expect(scene.children.length).toBeGreaterThan(0)
    expect(scene.children.length).toBeLessThan(70)
    const rock = scene.children[0] as THREE.Mesh
    const positions = rock.geometry.getAttribute('position')
    const worldYs = Array.from({ length: positions.count }, (_, i) => positions.getY(i) + rock.position.y)
    expect(Math.max(...worldYs)).toBeCloseTo(1010)
    expect(Math.min(...worldYs)).toBeCloseTo(970)
    expect(rock.rotation.x + rock.rotation.y + rock.rotation.z).toBe(0)
    rock.geometry.computeBoundingSphere()
    expect(rock.geometry.boundingSphere!.radius).toBeLessThan(140)
    const start = rock.position.clone()
    ejecta.update(0.5)
    expect(rock.position.x).toBeGreaterThan(start.x)
    expect(rock.position.y).toBeGreaterThan(start.y)
    ejecta.update(3.2)
    expect(scene.children).toHaveLength(0)
    ejecta.dispose()
  })
})
