import * as THREE from 'three'
import { expect, it } from 'vitest'
import { Pyroclastic } from './effects'
import type { Terrain } from './terrain'
import type { AssetLibrary } from './textures'

it('sustains outward ash currents at caldera sectors without an incandescent fountain',()=>{
  const texture=new THREE.Texture()
  const terrain={sampleGround:()=>0} as unknown as Terrain
  const pyro=new Pyroclastic({puff:texture} as AssetLibrary,terrain,64)
  pyro.start(0,1,[new THREE.Vector3(2000,0,0)],1.6)
  pyro.update(60,terrain,1)
  pyro.update(1.6,terrain,1)
  const p=pyro.points.geometry.getAttribute('position')
  const c=pyro.points.geometry.getAttribute('aColor')
  for(let i=0;i<64;i++) {
    expect(p.getX(i)).toBeGreaterThan(2000)
    expect(p.getY(i)).toBeGreaterThanOrEqual(12)
    expect(c.getX(i)-c.getY(i)).toBeLessThan(.02)
  }
  pyro.stop()
  expect(pyro.active).toBe(false)
  pyro.dispose()
  texture.dispose()
})
