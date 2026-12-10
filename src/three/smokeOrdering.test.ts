import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { BlastCloud } from './blastCloud'
import { Fountains, LavaJet, Pyroclastic } from './effects'
import { LavaSystem } from './lava'
import { Plume } from './plume'
import type { AssetLibrary } from './textures'
import type { Terrain } from './terrain'

describe('vent smoke compositing', () => {
  it('composites vent glow and opening clouds before dense ash, without a glowing smoke billboard', () => {
    const texture = new THREE.Texture()
    const assets = { puff: texture, crust: texture } as AssetLibrary
    const plume = new Plume(assets, 10)
    const effects = [new Fountains(assets, 10), new LavaJet(assets, 10),
      new Pyroclastic(assets, {} as Terrain, 10), new BlastCloud(assets)]
    const lava = new LavaSystem(new THREE.Scene(), assets)
    expect(lava.group.renderOrder).toBe(0)
    const surface = (lava as unknown as { lakeMat: { material: THREE.ShaderMaterial } }).lakeMat.material
    expect(surface.depthTest).toBe(true)
    expect(surface.depthWrite).toBe(true)
    expect(surface.polygonOffset).toBe(false)
    for (const effect of effects) expect(effect.points.renderOrder).toBeLessThan(plume.points.renderOrder)
    let sprites = 0
    lava.group.traverse(object => { if (object instanceof THREE.Sprite) sprites++ })
    expect(sprites).toBe(0)
    for (const effect of effects) effect.dispose()
    lava.dispose()
    plume.dispose()
    texture.dispose()
  })

  it('shades pyroclastic ash without HDR-emissive particle colors', () => {
    const texture = new THREE.Texture()
    const terrain = { sampleGround: () => 0 } as unknown as Terrain
    const pyro = new Pyroclastic({ puff: texture } as AssetLibrary, terrain, 20)
    pyro.start(100, 1)
    pyro.update(1, terrain, 1)
    const colors = pyro.points.geometry.getAttribute('aColor')
    expect(Math.max(...Array.from(colors.array as Float32Array))).toBeLessThan(0.5)
    expect((pyro.points.material as THREE.ShaderMaterial).toneMapped).toBe(true)
    pyro.dispose()
    texture.dispose()
  })
})
