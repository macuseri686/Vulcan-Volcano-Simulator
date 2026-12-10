import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VolcanoScene } from './VolcanoScene'
import { TYPE_BY_ID } from '../sim/data'

afterEach(() => vi.unstubAllGlobals())

function sceneStub() {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('location', { search: '' })
  return Object.assign(Object.create(VolcanoScene.prototype), {
    type: TYPE_BY_ID.strato,
    env: { id: 'camera-test' },
    derived: { columnKm: 13 },
    baseY: 1400, ventY: 3700, roam: false,
    windDir: new THREE.Vector2(1, 0),
    terrain: { analytic: () => 1400 },
    camera: { position: new THREE.Vector3(0, 6000, 12000), fov: 48 },
    controls: { target: new THREE.Vector3(0, 3000, 0), maxPolarAngle: 1.5 },
  })
}

describe('default volcano camera', () => {
  it('lifts the caldera eruption camera above the rim to expose its low floor lake', () => {
    const scene = sceneStub()
    scene.type = TYPE_BY_ID.caldera
    scene.frameEruption()
    const p = scene.tween.p1 as THREE.Vector3
    expect(p.y - scene.ventY).toBeGreaterThan(Math.hypot(p.x, p.z) * 0.45)
    expect(Math.hypot(p.x, p.z)).toBeLessThan(10000)
    expect(Math.atan2(p.z, p.x) * 180 / Math.PI).toBeCloseTo(TYPE_BY_ID.caldera.camera.azimuth)
  })
  it('frames formation from the open north-breach side', () => {
    const scene = sceneStub()
    scene.frameCamera()
    const p = scene.tween.p1 as THREE.Vector3
    expect(Math.atan2(p.z, p.x) * 180 / Math.PI).toBeCloseTo(-72)
    expect(p.y).toBeGreaterThan(scene.ventY + 1500)
  })

  it('keeps the mouth visible during eruption, independently of wind direction', () => {
    const scene = sceneStub()
    scene.frameEruption()
    const p = scene.tween.p1 as THREE.Vector3
    expect(Math.atan2(p.z, p.x) * 180 / Math.PI).toBeCloseTo(-72)
    expect(p.y - scene.ventY).toBeGreaterThan(1800)
    expect(Math.hypot(p.x, p.z)).toBeLessThan(7000)
    scene.windDir.set(-1, 1)
    scene.frameEruption()
    expect(scene.tween.p1.distanceTo(p)).toBeCloseTo(0)
  })

  it('does not override the roaming camera', () => {
    const scene = sceneStub()
    scene.roam = true
    scene.tween = null
    scene.frameCamera()
    scene.frameEruption()
    expect(scene.tween).toBeNull()
  })
})
