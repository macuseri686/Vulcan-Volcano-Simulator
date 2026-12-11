import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { Fountains, LavaJet } from './effects'
import type { AssetLibrary } from './textures'

describe('HDR eruption fountains', () => {
  it('gives ballistic spray hot HDR cores with atmospheric attenuation', () => {
    const fountain = new Fountains({ puff: new THREE.Texture() } as AssetLibrary, 96)
    fountain.start(new THREE.Vector3(0, 1000, 0), 1)
    fountain.update(.1, .1)
    const colors = fountain.points.geometry.getAttribute('aColor')
    expect(colors.getX(0)).toBeGreaterThan(5)
    expect(colors.getY(0)).toBeGreaterThan(1)
    const material = fountain.points.material as THREE.ShaderMaterial
    expect(material.fog).toBe(true)
    expect(material.fragmentShader).toContain('emission*=exp(-fogDensity')
    expect(material.fragmentShader).toContain('core*2.')
    fountain.dispose()
  })
  it('keeps fresh molten clots incandescent, then dims emission and lights as they cool', () => {
    const jet = new LavaJet({ puff: new THREE.Texture() } as AssetLibrary, 96)
    jet.start([new THREE.Vector3(0, 1000, 0)], 1, 1200, 200, .2)
    jet.update(.1, .1)
    expect(jet.dischargeActivity).toBeGreaterThan(0)
    expect(jet.dischargeActivity).toBeLessThanOrEqual(1)
    const hot = jet.points.geometry.getAttribute('aColor').getX(0)
    expect(hot).toBeGreaterThan(3)
    expect(jet.molten.instanceColor!.getX(0)).toBeGreaterThan(1)
    expect(jet.emissionLights.some(l => l.intensity > 0)).toBe(true)
    jet.setRateMultiplier(0)
    expect(jet.dischargeActivity).toBe(0)
    const parts = (jet as unknown as { parts: { age: number; life: number }[] }).parts
    for (const p of parts) p.age = p.life * .95
    jet.update(.01, .11)
    expect(jet.points.geometry.getAttribute('aColor').getX(0)).toBeLessThan(hot * .1)
    expect(jet.emissionLights.every(l => l.intensity === 0)).toBe(true)
    jet.stop()
    expect(jet.dischargeActivity).toBe(0)
    jet.dispose()
  })
})
