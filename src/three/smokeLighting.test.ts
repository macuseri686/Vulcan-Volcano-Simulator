import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { SmokeLighting, smokeLightFalloff } from './smokeLighting'
import { Plume } from './plume'
import { linkDaylight } from './daylight'
import type { AssetLibrary } from './textures'

describe('smoke illumination', () => {
  it('limits thermal light to the source neighborhood and has smooth falloff', () => {
    expect(smokeLightFalloff(0, 1000)).toBe(1)
    expect(smokeLightFalloff(200, 1000)).toBeGreaterThan(smokeLightFalloff(700, 1000))
    expect(smokeLightFalloff(1000, 1000)).toBe(0)
    expect(smokeLightFalloff(1500, 1000)).toBe(0)
  })
  it('keeps lava light independent of night illumination inside the smoke volume', () => {
    const plume = new Plume({} as AssetLibrary)
    const lighting = new SmokeLighting()
    lighting.attach(plume.points)
    const camera = new THREE.PerspectiveCamera()
    lighting.begin(camera, .025, 0)
    lighting.add({ position: new THREE.Vector3(0, 1000, 0), radius: 500, power: 1 })
    expect(lighting.uniforms.uSmokeLightCount.value).toBe(1)
    expect(lighting.uniforms.uSmokeColors.value[0].r).toBeGreaterThan(1)
    const shader = plume.points.material
    expect(shader.fragmentShader).toContain('localGlow*exp(-nearBlocker*.55)')
    expect(shader.fragmentShader.indexOf('vec3 localGlow=')).toBeLessThan(shader.fragmentShader.indexOf('for (int i = 0; i < 8;'))
    expect(shader.vertexShader).toContain('vSmokeWorld=(uSmokeViewToWorld*mvPosition).xyz')
    linkDaylight(plume.points, { value: .025 })
    expect(shader.fragmentShader).not.toContain('gl_FragColor.rgb *= uSceneDaylight')
    expect(shader.uniforms.uSmokeLights).toBe(lighting.uniforms.uSmokeLights)
    plume.dispose()
  })
  it('caps light work, accepts lightning flashes, and clears old sources each frame', () => {
    const lighting = new SmokeLighting()
    const camera = new THREE.PerspectiveCamera()
    lighting.begin(camera, .5, 1)
    for (let i = 0; i < 20; i++) lighting.add({ position: new THREE.Vector3(i, 0, 0), radius: 200, power: 1 })
    expect(lighting.uniforms.uSmokeLightCount.value).toBe(8)
    expect(lighting.uniforms.uSmokeFlash.value).toBe(1)
    lighting.begin(camera, .025, 0)
    expect(lighting.uniforms.uSmokeLightCount.value).toBe(0)
    expect(lighting.uniforms.uSmokeFlash.value).toBe(0)
  })
})
