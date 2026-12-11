import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { formationJetShape, formationClastRate, formationClastHeat } from './formationJet'
import { mulberry32 } from '../lib/noise'
import { FormationSystem } from './formation'
import { ENV_BY_ID, TYPE_BY_ID } from '../sim/data'
import { FORMATION_EVENTS, type FormationEvent } from '../sim/formation'
import type { Terrain } from './terrain'

describe('coherent formation fountains', () => {
  it('concentrates most spatter in a central jet and bounds the wider bombs', () => {
    const random = mulberry32(4817)
    const samples = Array.from({ length: 1000 }, () => formationJetShape('tephra', 'strato', 4000, 500, 2200, random))
    expect(samples.filter(s => s.distance < 4000 * .08).length).toBeGreaterThan(790)
    expect(Math.max(...samples.map(s => s.distance))).toBeLessThan(4000 * .24)
    expect(Math.max(...samples.map(s => s.peak))).toBeLessThan(450)
    expect(Math.max(...samples.map(s => s.size))).toBeLessThan(10)
  })
  it('keeps lava spatter inside a narrow footprint and increases its emission budget', () => {
    const random = mulberry32(991)
    for (let i = 0; i < 1000; i++) {
      const sample = formationJetShape('lava', 'strato', 4000, 500, 2200, random)
      expect(sample.distance).toBeLessThanOrEqual(125)
    }
    expect(formationClastRate('lava', 'strato') * .6).toBeGreaterThan(120)
    expect(formationClastRate('tephra', 'strato')).toBe(200)
    expect(formationClastRate('tephra', 'cinder')).toBeGreaterThan(200)
    expect(formationClastRate('steam-blast', 'maar')).toBe(110)
  })
  it('retains incandescent heat through landing, then cools to a black crust', () => {
    expect(formationClastHeat('lava', .1, 1.5)).toBe(1)
    expect(formationClastHeat('tephra', 1.5, 1.5)).toBeGreaterThan(.5)
    expect(formationClastHeat('lava', 2.5, 1.5)).toBe(0)
    expect(formationClastHeat('steam-blast', .1, 1.5)).toBe(0)
  })
  it('renders irregular, hot instances and provides bounded local illumination', () => {
    const system = new FormationSystem({ renderedHeight: () => 0 } as unknown as Terrain)
    Object.assign(system, { type: TYPE_BY_ID.strato, env: ENV_BY_ID.mountain })
    system.group.visible = true
    const internal = system as unknown as {
      spawn(event: FormationEvent): void
      updateClasts(dt: number): void
      clasts: THREE.InstancedMesh
    }
    for (let i = 0; i < 40; i++) internal.spawn(FORMATION_EVENTS.strato[0])
    internal.updateClasts(.1)
    system.setDaylight(.025)
    expect(internal.clasts.count).toBe(40)
    expect(internal.clasts.geometry.getAttribute('aHeat').getX(0)).toBe(1)
    expect(internal.clasts.geometry.getAttribute('normal')).toBeDefined()
    const material = internal.clasts.material as THREE.MeshStandardMaterial
    const shader = {
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader: '#include <common>\n#include <emissivemap_fragment>',
      uniforms: {},
    } as Parameters<typeof material.onBeforeCompile>[0]
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('vec3 clastRadiance')
    // "radiance" is already declared by three.js's PBR lighting chunks.
    expect(shader.fragmentShader).not.toContain('vec3 radiance =')
    expect(shader.fragmentShader).toContain('pow(vClastHeat,2.4)')
    expect(system.heatSources.some(s => s.power > 0)).toBe(true)
    internal.updateClasts(5)
    system.setDaylight(.025)
    expect(internal.clasts.count).toBe(0)
    expect(system.heatSources.every(s => s.power === 0)).toBe(true)
    system.dispose()
  })
})
