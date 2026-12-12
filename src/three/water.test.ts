import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { Water } from './water'
import type { Terrain } from './terrain'
import type { AssetLibrary } from './textures'
import type { EnvironmentDef } from '../sim/data'

describe('shared ocean surface', () => {
  it('starts the wave at water, not under a wide coastal plain', () => {
    const water = new Water(
      { waterNormal: new THREE.Texture(), puff: new THREE.Texture() } as AssetLibrary,
      { linkShore() {}, renderedHeight: (x: number) => 6000-x } as unknown as Terrain,
    )
    water.buildMask({ seaLevel: 0 } as EnvironmentDef)
    expect(water.waveStartRadius).toBeGreaterThan(6000)
    expect(water.waveStartRadius).toBeLessThan(6100)
    water.dispose()
  })
  it('shares live sky, depth and wave uniforms with breaking spray', () => {
    const linkShore = vi.fn()
    const water = new Water(
      { waterNormal: new THREE.Texture(), puff: new THREE.Texture() } as AssetLibrary,
      { linkShore } as unknown as Terrain,
    )
    const sky = {
      uPanorama: { value: new THREE.Texture() }, uHasPanorama: { value: 1 },
      uDaylight: { value: .6 }, uWeather: { value: .8 },
    }
    water.linkSky(sky)
    const material = water.mesh.material as THREE.ShaderMaterial
    const spray = water.mesh.children[0].children[0] as THREE.Points
    expect((spray.material as THREE.ShaderMaterial).uniforms).toBe(material.uniforms)
    expect(material.uniforms.uDaylight).toBe(sky.uDaylight)
    expect(material.uniforms.uSkyWeather).toBe(sky.uWeather)
    expect(linkShore.mock.calls[0][0].tShoreField).toBe(material.uniforms.tMask)
    expect(material.uniforms.tMask.value.type).toBe(THREE.FloatType)
    water.setWave(10, 20, 500, 1.2)
    expect(material.uniforms.uWave.value.toArray()).toEqual([10, 20, 500, 1.2])
    expect(water.mesh.children[0].visible).toBe(true)
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(100, 50, -200)
    water.update(4, new THREE.Vector3(0, 1, 0), new THREE.Color(), camera, new THREE.Vector2(.9, .3))
    expect(material.uniforms.uWind.value.toArray().every(Number.isFinite)).toBe(true)
    water.mesh.updateMatrixWorld(true)
    expect(spray.getWorldPosition(new THREE.Vector3()).toArray()).toEqual([0, 0, 0])
    water.setWave(0, 0, -1, 0)
    expect(water.mesh.children[0].visible).toBe(false)
    water.dispose()
  })
})
