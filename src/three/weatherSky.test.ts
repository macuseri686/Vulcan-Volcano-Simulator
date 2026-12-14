import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CloudDeck } from './clouds'
import { SkyRig } from './sky'
import { ENV_BY_ID } from '../sim/data'
import type { AssetLibrary } from './textures'

describe('storm sky and world cloud bank', () => {
  it('keeps the shadow projection anchored during eruption dimming and sub-texel flight', () => {
    const assets = { envMap: async () => null } as unknown as AssetLibrary
    const sky = new SkyRig({} as THREE.WebGLRenderer, new THREE.Scene(), assets, ENV_BY_ID.mountain)
    const camera=new THREE.PerspectiveCamera()
    camera.position.set(1850,640,-1020)
    sky.setHour(15)
    sky.setShadowFocus(camera,600,1200)
    const focus=sky.sun.target.position.clone()
    sky.setEruptionDim(.65)
    expect(sky.sun.target.position.equals(focus)).toBe(true)
    const right=new THREE.Vector3().crossVectors(camera.up,sky.sunDir).normalize()
    const texel=sky.sun.shadow.camera.right*2/sky.sun.shadow.mapSize.x
    camera.position.x+=2.43
    sky.setShadowFocus(camera,600,1200)
    const shift=sky.sun.target.position.clone().sub(focus).dot(right)/texel
    expect(shift).toBeCloseTo(Math.round(shift),8)
    sky.dispose()
  })
  it('fills the sky and adds a fixed-altitude low deck, independent of camera translation', () => {
    const assets = { cloudField: new THREE.Texture() } as AssetLibrary
    const clouds = new CloudDeck(assets), camera = new THREE.PerspectiveCamera()
    clouds.setWeather('storm', 620)
    expect(clouds.layer.visible).toBe(true)
    expect(clouds.layer.position.y).toBe(4820)
    const position = clouds.layer.position.clone()
    camera.position.set(8000, 7000, -3000)
    clouds.update(1, camera, new THREE.Vector3(0, 1, 0), new THREE.Color(1, 1, 1), 0)
    expect(clouds.layer.position.equals(position)).toBe(true)
    const u = (clouds.mesh.material as THREE.ShaderMaterial).uniforms
    expect(u.uWeather.value).toBe(1)
    expect(clouds.mesh.position.equals(camera.position)).toBe(true)
    clouds.setWeather('clear', 620)
    expect(clouds.layer.visible).toBe(false)
    expect(u.uWeather.value).toBe(0)
    clouds.dispose()
  })
  it('removes the clamped horizon texture and dissolves the finite cloud-bank edge', () => {
    const clouds = new CloudDeck({ cloudField: new THREE.Texture() } as AssetLibrary)
    const dome = clouds.mesh.material as THREE.ShaderMaterial
    const layer = clouds.layer.material as THREE.ShaderMaterial
    expect(dome.fragmentShader).toContain('dens = mix(.52,dens,horizonDetail)')
    expect(dome.fragmentShader).toContain('col = mix(uHorizonColor,col,horizonDetail)')
    expect(dome.fragmentShader).not.toContain('smoothstep(-.1,.08,d.y)')
    expect(layer.fragmentShader).toContain('smoothstep(.018,.11,grazing)')
    expect(layer.fragmentShader).toContain('smoothstep(18000.,38000.,range)')
    const tint = new THREE.Color(.1, .2, .3)
    clouds.setHorizon(tint)
    expect(dome.uniforms.uHorizonColor.value.equals(tint)).toBe(true)
    clouds.dispose()
  })
  it('suppresses direct sunlight and the photographic clear sky in a storm', () => {
    const assets = { envMap: async () => null } as unknown as AssetLibrary
    const sky = new SkyRig({} as THREE.WebGLRenderer, new THREE.Scene(), assets, ENV_BY_ID.mountain)
    sky.setHour(12)
    const sunlight = sky.sun.intensity
    sky.setWeather('storm')
    expect(sky.sun.intensity).toBeLessThan(sunlight * .1)
    const u = sky.sky.material.uniforms
    expect(u.uWeather.value).toBe(1)
    expect(u.uStorm.value).toBe(1)
    sky.setWeather('snow')
    expect(u.uWeather.value).toBeGreaterThan(.8)
    sky.setWeather('clear')
    expect(sky.sun.intensity).toBe(sunlight)
    sky.dispose()
  })
})
