import { expect, it } from 'vitest'
import { TYPE_BY_ID, typeDefaults } from '../sim/data'
import { formationHeight } from '../sim/terrainMath'
import { Hydrothermal } from './hydrothermal'
import { PillowFlows } from './pillowFlows'

const terrain={renderedHeight:()=>-180}

it('excavates the throat before lobes advance onto opposing flanks',()=>{
  const height=(x:number,p:number)=>formationHeight(TYPE_BY_ID.submarine,typeDefaults('submarine'),x,0,p)
  expect(height(0,.095)).toBeLessThan(height(100,.095)-70)
  expect(height(0,1)).toBeLessThan(height(100,1)-55)
  const flows=new PillowFlows()
  const reach=(progress:number)=>{
    flows.update(terrain,progress,0)
    const g=flows.mesh.geometry
    const pos=g.attributes.position
    let max=-Infinity,min=Infinity
    for(let i=0;i<g.drawRange.count;i++){
      const j=g.index!.getX(i)
      if(pos.getY(j)<=-180) continue
      max=Math.max(max,pos.getX(j))
      min=Math.min(min,pos.getX(j))
    }
    return {min,max}
  }
  expect(reach(.095).max).toBe(-Infinity)
  const early=reach(.145), late=reach(.24)
  expect(early.max).toBeGreaterThan(60)
  expect(late.max).toBeGreaterThan(early.max+60)
  expect(late.min).toBeLessThan(-130)
  flows.dispose()
})

it('deposits foam only after ascent, even when the observer surfaces first',()=>{
  const gas=new Hydrothermal()
  const outlet=[{x:0,z:0,radius:61}]
  const foam=()=>gas.foam.image.data.some(v=>v>0)
  for(let i=0;i<20;i++) gas.update(.05,0,terrain,outlet,1000,-100)
  expect(gas.points.visible).toBe(true)
  const pos=gas.points.geometry.attributes.position
  const radii=Array.from({length:gas.points.geometry.drawRange.count},(_,i)=>Math.hypot(pos.getX(i),pos.getZ(i)))
  expect(Math.max(...radii)).toBeGreaterThan(55)
  expect(Math.max(...radii)).toBeLessThan(74)
  expect(gas.surfaceActivity).toBe(0)
  expect(foam()).toBe(false)
  for(let i=0;i<65;i++) gas.update(.05,0,terrain,[],1000,100)
  expect(gas.points.visible).toBe(false)
  expect(gas.activity).toBe(0)
  expect(foam()).toBe(true)
  expect(gas.surfaceActivity).toBeGreaterThan(0)
  gas.reset()
  expect(foam()).toBe(false)
  gas.dispose()
})
