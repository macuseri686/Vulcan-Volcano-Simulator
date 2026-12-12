import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  flatRockNormal, rockNormalForPair, ROCK_ALBEDO_GLSL, ROCK_FRAME_GLSL,
  ROCK_LAYER_BLEND, ROCK_NORMAL_GLSL,
} from './rockMapping'

describe('matched photographic rock relief', () => {
  it('randomizes patches with stable mip gradients at landscape scale', () => {
    expect(ROCK_FRAME_GLSL).toContain('textureGrad(source')
    expect(ROCK_FRAME_GLSL).toContain('floor(uv)')
    expect(ROCK_ALBEDO_GLSL).toContain('triScale = 280.0')
    expect(ROCK_ALBEDO_GLSL).not.toMatch(/\+\s*warp/)
  })
  it('provides matched side projections for non-rock photos and their normals too', () => {
    expect(ROCK_FRAME_GLSL).toContain('terrainPhoto(sampler2D source')
    expect(ROCK_FRAME_GLSL).toContain('world.zy/scale')
    expect(ROCK_FRAME_GLSL).toContain('world.xz/scale')
    expect(ROCK_FRAME_GLSL).toContain('world.xy/scale')
    expect(ROCK_FRAME_GLSL).toContain('terrainPhotoNormal(sampler2D source')
  })
  it('samples both albedo layers and their normals at the same projected coordinates', () => {
    const albedoUVs = [...ROCK_ALBEDO_GLSL.matchAll(/rockSample\(tRock, (\w+)\)/g)].map(m => m[1])
    const normalUVs = [...ROCK_NORMAL_GLSL.matchAll(/rockSample\(normalMap, (\w+)\)/g)].map(m => m[1])
    expect(albedoUVs).toHaveLength(6)
    expect(normalUVs).toEqual(albedoUVs)
    expect(new Set(albedoUVs).size).toBe(6)
    expect(ROCK_NORMAL_GLSL).toContain(ROCK_LAYER_BLEND.toFixed(9))
    expect(ROCK_NORMAL_GLSL).not.toMatch(/7\.31|rockCleft|rockJoint/)
  })

  it('uses the UV derivatives to orient normal relief, including rotated layers and opposite faces', () => {
    expect(ROCK_FRAME_GLSL).toContain('dFdx(uv)')
    expect(ROCK_FRAME_GLSL).toContain('dFdy(uv)')
    expect(ROCK_FRAME_GLSL).toContain('cross(dy, geometric)')
    expect(ROCK_FRAME_GLSL).toContain('cross(geometric, dx)')
    expect(ROCK_FRAME_GLSL).toContain('n.xy *= strength')
  })

  it('uses a neutral normal rather than unrelated relief when either half of the pair is missing', () => {
    const albedo = new THREE.Texture(), normal = new THREE.Texture()
    expect(rockNormalForPair(albedo, normal)).toBe(normal)
    const missingNormal = rockNormalForPair(albedo, null) as THREE.DataTexture
    expect(Array.from(missingNormal.image.data)).toEqual([128, 128, 255, 255])
    let disposed = false
    normal.addEventListener('dispose', () => { disposed = true })
    const missingAlbedo = rockNormalForPair(null, normal) as THREE.DataTexture
    expect(disposed).toBe(true)
    expect(Array.from(missingAlbedo.image.data)).toEqual([128, 128, 255, 255])
    const flat = flatRockNormal()
    expect(flat.colorSpace).toBe(THREE.NoColorSpace)
    missingNormal.dispose()
    missingAlbedo.dispose()
    flat.dispose()
    albedo.dispose()
  })
})
