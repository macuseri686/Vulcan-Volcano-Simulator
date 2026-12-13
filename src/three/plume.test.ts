import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { Plume } from './plume'
import { makeSmokeNoise } from './smokeVolume'
import type { AssetLibrary } from './textures'
import { LavaJet } from './effects'

describe('volumetric eruption billows', () => {
  it('merges caldera ring-vent ash into one upper column, not separate smokestacks', () => {
    const plume=new Plume({} as AssetLibrary,100)
    plume.setIntensity(1)
    const update=()=>plume.update(10,8000,1000,.1,.7,0,new THREE.Vector2(1,0),
      new THREE.Color('white'),1200,new THREE.Vector3(0,1,0))
    update()
    const p=plume.points.geometry.getAttribute('aCenter')
    const age=plume.points.geometry.getAttribute('aAge')
    const upper=new Map(Array.from({length:100},(_,i)=>[age.getX(i),[p.getX(i),p.getY(i),p.getZ(i)]] as const))
    plume.setVents([new THREE.Vector3(1800,1000,0)],1000,1500)
    update()
    for(let i=0;i<100;i++) if(age.getX(i)>.6)
      expect([p.getX(i),p.getY(i),p.getZ(i)]).toEqual(upper.get(age.getX(i)))
    plume.dispose()
  })
  it('widens basal ash to the mouth while preserving the upper column', () => {
    const plume = new Plume({} as AssetLibrary, 768)
    plume.setIntensity(1)
    const update = (mouthRadius: number) => {
      plume.update(10, 8000, 2000, 0.1, 0.6, 0, new THREE.Vector2(1, 0),
        new THREE.Color('white'), 1200, new THREE.Vector3(0.4, 0.7, 0.6), 1, undefined, mouthRadius)
      const p = plume.points.geometry.getAttribute('aCenter')
      const age = plume.points.geometry.getAttribute('aAge')
      return Array.from({ length: p.count }, (_, i) => ({
        age: age.getX(i), x: p.getX(i), y: p.getY(i), z: p.getZ(i),
      }))
    }
    const narrow = update(0), broad = update(470 * 0.82)
    const basalWidth = (points: typeof narrow) => {
      const base = points.filter(p => p.age > 0.005 && p.age < 0.045)
      return base.reduce((sum, p) => sum + Math.hypot(p.x, p.z), 0) / base.length
    }
    expect(basalWidth(broad)).toBeGreaterThan(basalWidth(narrow) * 1.5)
    const oldUpper = new Map(narrow.filter(p => p.age > 0.3).map(p => [p.age, p]))
    for (const point of broad.filter(p => p.age > 0.3)) expect(point).toEqual(oldUpper.get(point.age))
    plume.dispose()
  })
  it('uses world-sized instances, bounded quality budgets and a 3D density field', () => {
    const noise = makeSmokeNoise(8)
    expect(noise.image.data.length).toBe(512)
    expect(new Set(noise.image.data).size).toBeGreaterThan(100)
    expect(noise.wrapR).toBe(THREE.RepeatWrapping)
    noise.dispose()
    const plume = new Plume({} as AssetLibrary)
    expect(plume.points.isMesh).toBe(true)
    expect(plume.points.geometry.instanceCount).toBe(768)
    expect(plume.points.material.vertexShader).not.toContain('gl_PointSize')
    expect(plume.points.material.fragmentShader).toContain('sampler3D')
    plume.setQuality('balanced')
    expect(plume.points.geometry.instanceCount).toBe(384)
    expect(plume.points.material.uniforms.uSteps.value).toBe(4)
    plume.setQuality('high')
    expect(plume.points.geometry.instanceCount).toBe(576)
    plume.dispose()
  })

  it('fills the plume, evolves its billows and sorts their depth for the camera', () => {
    const plume = new Plume({} as AssetLibrary, 100)
    plume.setIntensity(1)
    const camera = new THREE.PerspectiveCamera(48)
    camera.position.set(2000, 5000, 8000)
    camera.lookAt(0, 5000, 0)
    camera.updateMatrixWorld()
    const update = (time: number) => plume.update(time, 8000, 2000, 0.1, 0.6, 25,
      new THREE.Vector2(1, 0), new THREE.Color('white'), 1200, new THREE.Vector3(0.4, 0.7, 0.6), 1, camera)
    update(10)
    const positions = plume.points.geometry.getAttribute('aCenter')
    const before = Array.from(positions.array as Float32Array)
    let lastDepth = -Infinity
    let opaque = 0
    for (let i = 0; i < positions.count; i++) {
      const point = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(camera.matrixWorldInverse)
      expect(Number.isFinite(point.x + point.y + point.z)).toBe(true)
      expect(point.z).toBeGreaterThanOrEqual(lastDepth - 0.01)
      lastDepth = point.z
      if (plume.points.geometry.getAttribute('aDensity').getX(i) > 0.5) opaque++
    }
    expect(opaque).toBeGreaterThan(50)
    update(11)
    expect(Array.from(positions.array as Float32Array)).not.toEqual(before)
    plume.dispose()
  })

  it('keeps a denser visible molten core and larger clots in the fountain', () => {
    const texture = new THREE.Texture()
    const jet = new LavaJet({ puff: texture } as AssetLibrary, 1000)
    jet.start([new THREE.Vector3(0, 2000, 0)], 1, 600, 130, 0.4)
    jet.update(0.3, 1)
    const sizes = jet.points.geometry.getAttribute('aSize')
    expect(jet.molten.count).toBe(640)
    expect(Math.max(...Array.from(sizes.array as Float32Array))).toBeGreaterThan(3)
    expect(jet.molten.visible).toBe(true)
    jet.dispose()
    texture.dispose()
  })
})
