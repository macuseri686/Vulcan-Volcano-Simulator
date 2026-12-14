import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { GroundDetail, groundRelief } from './groundDetail'
import type { Terrain } from './terrain'
import type { AssetLibrary } from './textures'

function fixture() {
  const terrain = {
    geometry: new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)),
    renderedHeight: (x: number, z: number) => x * .02 + z * .03,
    forestSurfaceAt: () => ({ vegetation: 0, snow: 0 }),
  }
  const assets = { textures: { lava: { albedo: new THREE.Texture(), normal: new THREE.Texture() } } }
  const detail = new GroundDetail(terrain as unknown as Terrain, assets as unknown as AssetLibrary)
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(4, 2, 0)
  return { detail, terrain, camera }
}

describe('bounded camera-local displaced ground', () => {
  it('projects local albedo and normals onto all axes rather than stretching XZ UVs', () => {
    const { detail } = fixture()
    const shader = {
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader: '#include <common>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <alphatest_fragment>',
      uniforms: {},
    }
    const material = detail.mesh.material as THREE.MeshStandardMaterial
    material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('terrainPhoto(map,vReliefPos')
    expect(shader.fragmentShader).toContain('terrainPhotoNormal(normalMap,vReliefPos')
    expect(shader.fragmentShader).toContain('vExposure < threshold')
    detail.dispose()
  })
  it('builds real, shadow-casting triangles with sub-metre relief', () => {
    const { detail, camera, terrain } = fixture()
    expect(detail.update(.3, camera, true)).toBe(true)
    const geo = detail.mesh.geometry, p = geo.getAttribute('position')
    expect(p.count).toBeLessThan(7000)
    expect(geo.index!.count).toBeGreaterThan(30000)
    expect(detail.mesh.castShadow).toBe(true)
    expect(detail.mesh.customDepthMaterial).toBeDefined()
    let maximum = 0
    for (let i = 0; i < p.count; i++) {
      const relief = p.getY(i) - terrain.renderedHeight(p.getX(i), p.getZ(i))
      expect(relief).toBeGreaterThan(-.00001)
      maximum = Math.max(maximum, relief)
    }
    expect(maximum).toBeGreaterThan(.1)
    expect(maximum).toBeLessThan(1)
    detail.dispose()
  })
  it('rebuilds against changed live terrain and skips unchanged frames', () => {
    const { detail, camera, terrain } = fixture()
    detail.update(.3, camera, true)
    expect(detail.update(.3, camera, true)).toBe(false)
    terrain.geometry.getAttribute('position').needsUpdate = true
    expect(detail.update(.3, camera, true)).toBe(true)
    detail.dispose()
  })
  it('publishes a complete ground patch even when flight spans multiple update slices', () => {
    const {detail,camera}=fixture()
    const position=detail.mesh.geometry.getAttribute('position')
    expect(detail.update(.3,camera,true,0)).toBe(false)
    expect(detail.mesh.visible).toBe(false)
    expect(detail.update(.01,camera,true)).toBe(true)
    const version=position.version
    camera.position.x+=12
    expect(detail.update(.3,camera,true,0)).toBe(false)
    expect(detail.mesh.visible).toBe(true)
    expect(position.version).toBe(version)
    expect(detail.update(.01,camera,true)).toBe(true)
    expect(position.version).toBeGreaterThan(version)
    expect(position.getX(0)).toBe(camera.position.x)
    detail.dispose()
  })
  it('does not replace forest or snow with dark blocks', () => {
    const { detail, camera, terrain } = fixture()
    terrain.forestSurfaceAt = () => ({ vegetation: 0, snow: 1 })
    detail.update(.3, camera, true)
    expect(Array.from(detail.mesh.geometry.getAttribute('aExposure').array).every(x => x === 0)).toBe(true)
    detail.dispose()
  })
  it('disables the patch at orbit distance or on balanced quality', () => {
    const { detail, camera } = fixture()
    camera.position.y = 900
    expect(detail.update(.3, camera, true)).toBe(false)
    expect(detail.mesh.visible).toBe(false)
    camera.position.y = 2
    detail.update(.3, camera, false)
    expect(detail.mesh.visible).toBe(false)
    detail.dispose()
  })
  it('samples a deterministic world-anchored height field', () => {
    expect(groundRelief(100, -20)).toBe(groundRelief(100, -20))
    expect(groundRelief(100, -20)).not.toBe(groundRelief(101, -20))
  })
})
