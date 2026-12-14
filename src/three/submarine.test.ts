import { expect, it } from 'vitest'
import { BufferAttribute, BufferGeometry, DataTexture } from 'three'
import { Terrain } from './terrain'
import { TERRAIN_SEGMENTS as segments } from './terrainLayout'
import { TYPE_BY_ID, typeDefaults } from '../sim/data'
import { formationHeight } from '../sim/terrainMath'
import { Hydrothermal } from './hydrothermal'
import { PillowFlows } from './pillowFlows'

const terrain={renderedHeight:()=>-180,lavaGroundTexture:new DataTexture()}

it('streams the same rising ground to lava and mesh even with a tiny slice budget',()=>{
  const count=segments*4
  const positions=new Float32Array(count*3)
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(positions,3))
  geometry.setAttribute('normal',new BufferAttribute(new Float32Array(count*3),3))
  for(let i=0;i<count;i++){
    const angle=i*2*Math.PI/segments,r=Math.floor(i/segments)
    positions[i*3]=r*Math.cos(angle)
    positions[i*3+2]=r*Math.sin(angle)
  }
  const heights=new Float32Array(segments*2)
  const ventHeights=new DataTexture(heights,segments,2)
  const ground=Object.assign(Object.create(Terrain.prototype),{
    built:true,geometry,positions,ventHeights,uniforms:{},normalRow:1,
    baseY:new Float32Array(count).fill(-500),forestSurfaceData:new Float32Array(count*4),
    forestSurfaceTexture:new DataTexture(),edifice:Array.from(heights.keys()),
    formKeys:[0,.5,1],frames:[0,500,1000].map(h=>new Float32Array(count).fill(h)),
    splatW:.5,lastForestProgress:0,
  }) as Terrain
  for(const p of [.49,.501,.502]){
    ground.setProgress(p,.001)
    ground.stepProgress(.001)
    for(const i of [0,segments,segments*2-1]){
      expect(positions[i*3+1]).toBeCloseTo(p*1000-500)
      expect(heights[i]).toBe(positions[i*3+1])
    }
  }
})

it('excavates the throat before lobes advance onto opposing flanks',()=>{
  const height=(x:number,p:number)=>formationHeight(TYPE_BY_ID.submarine,typeDefaults('submarine'),x,0,p)
  expect(height(0,.095)).toBeLessThan(height(100,.095)-70)
  expect(height(0,1)).toBeLessThan(height(100,1)-55)
  const flows=new PillowFlows()
  const reach=(progress:number)=>{
    flows.update(terrain,progress,0)
    const x=flows.outlets.map(tip=>tip.x)
    return {min:Math.min(...x),max:Math.max(...x)}
  }
  expect(reach(.095).max).toBe(-Infinity)
  const early=reach(.145), late=reach(.24)
  expect(early.max).toBeGreaterThan(60)
  expect(late.max).toBeGreaterThan(early.max+60)
  expect(late.min).toBeLessThan(-130)
  flows.dispose()
})

it('raises melt to the lowest rim while the crater floor is still submerged, then drains',()=>{
  const flows=new PillowFlows()
  const ground={...terrain,renderedHeight:(x:number,z:number)=>Math.hypot(x,z)<50 ? -50 : 28+z*.1}
  flows.update(ground,.73,52)
  expect(flows.pool.visible).toBe(true)
  expect(flows.pool.position.y).toBeGreaterThan(0)
  expect(flows.pool.position.y).toBeLessThan(19)
  flows.update(ground,1,72)
  expect(flows.pool.visible).toBe(false)
  expect(flows.mesh.visible).toBe(false)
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
