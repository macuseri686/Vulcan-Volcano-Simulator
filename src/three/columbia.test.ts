import { expect, it } from 'vitest'
import { Texture, Vector3 } from 'three'
import { columbiaVents, regionalHeight } from './columbia'
import { RiftMelt } from './riftMelt'
import { regionalFractures } from '../sim/columbiaFractures'

it('drains the ice-dammed lake before downstream flooding and leaves scoured ground',()=>{
  const flow=new Texture(),geo=new Texture(),route=new Texture()
  flow.userData.pixels=new Uint8ClampedArray(1024*1024*4).fill(255)
  geo.userData.pixels=new Uint8ClampedArray(1024*1024*4)
  const pixels=route.userData.pixels=new Uint8ClampedArray(1024*1024*4)
  const height=(t:number)=>regionalHeight(0,400,0,(2+t)/3,flow,geo,undefined,-1,false,undefined,route)
  for(let i=0;i<pixels.length;i+=4){
    geo.userData.pixels[i+1]=255
    pixels[i+2]=255
  }
  expect(height(.51)).toBeGreaterThan(height(.554))
  expect(height(.634)).toBeGreaterThan(height(.554))
  for(let i=0;i<pixels.length;i+=4)pixels.set([128,255,0,192],i)
  expect(height(.55)).toBeCloseTo(height(.49))
  expect(height(.60)).toBeGreaterThan(height(.55))
  const shallow=height(1)
  expect(shallow).toBeLessThan(height(.49))
  for(let i=3;i<pixels.length;i+=4)pixels[i]=255
  expect(height(.49)).toBe(400)
  expect(height(1)).toBeLessThan(shallow-100)
  expect(height(1)).toBeGreaterThan(0)
  for(let i=3;i<pixels.length;i+=4)pixels[i]=128
  expect(height(1)).toBe(400)
})

it('exposes a submerged Sound after retreat while leaving nearby uplands above sea level',()=>{
  const flow=new Texture(),geo=new Texture()
  flow.userData.pixels=new Uint8ClampedArray(1024*1024*4).fill(255)
  const pixels=geo.userData.pixels=new Uint8ClampedArray(1024*1024*4)
  const history=new Texture()
  const ice=history.userData.pixels=new Uint8ClampedArray(1280*640*4)
  for(let i=0;i<ice.length;i+=4)ice.set([125,204,65,255],i)
  const height=(t:number,y=80)=>regionalHeight(-8200,y,-5400,(t+2)/3,flow,geo,undefined,-1,false,history)
  expect(height(0)).toBe(80)
  expect(height(.6)).toBeGreaterThan(80)
  expect(height(.6,-120)).toBeCloseTo(height(.6))
  expect(height(.91,-120)).toBe(-120)
  expect(height(.91)).toBeLessThan(0)
  expect(height(1)).toBeLessThan(0)
  pixels.fill(255)
  expect(height(1)).toBeGreaterThan(0)
  expect(height(0)).toBe(80)
})

it('keeps new basalt above the sediment after cooling and during a subsequent pulse',()=>{
  const flow=new Texture(),geo=new Texture()
  flow.userData.pixels=new Uint8ClampedArray(1024*1024*4).fill(125)
  geo.userData.pixels=new Uint8ClampedArray(1024*1024*4).fill(240)
  const ground=(clock:number,settled=false)=>regionalHeight(0,120,0,1,flow,geo,undefined,clock,settled)
  const before=ground(-1)
  expect(ground(.08)).toBe(before)
  expect(ground(.58)).toBeGreaterThan(before)
  expect(ground(1)).toBe(ground(.58))
  expect(ground(.08,true)).toBe(ground(1))
  flow.userData.pixels.fill(255)
  expect(ground(1,true)).toBe(ground(-1))
})

it('keeps dry splays and bridges separate from the five active segments',()=>{
  const vents:Vector3[]=[]
  columbiaVents(vents,.04,false,()=>100)
  expect(new Set(vents.map((v:Vector3 & {segment?:number})=>v.segment)).size).toBe(5)
  expect(regionalFractures(400).some(line=>!line.strength)).toBe(true)
  expect(regionalFractures(605).some(line=>line.strength)).toBe(false)
})

it('buries plateau basalt but incises the river bed below the original surface',()=>{
  const flow=new Texture(), geo=new Texture()
  flow.userData.pixels=new Uint8ClampedArray(1024*1024*4).fill(125)
  const pixels=geo.userData.pixels=new Uint8ClampedArray(1024*1024*4)
  const ground=(seconds:number)=>regionalHeight(0,120,0,seconds/108,flow,geo)
  pixels.fill(255)
  for(let i=2;i<pixels.length;i+=4)pixels[i]=0
  expect(ground(0)).toBe(120)
  expect(ground(72)).toBeGreaterThan(120)
  expect(ground(108)).toBeGreaterThan(ground(72))
  pixels.fill(0)
  expect(ground(108)).toBeLessThan(120)
})

it('reuses the rift surface through each opening and restores local coordinates on switch',()=>{
  const renderedHeight=()=>100
  const melt=new RiftMelt({renderedHeight})
  const {geometry}=melt.mesh
  const vents:Vector3[]=[]
  const z=geometry.attributes.position.getZ(0)
  for(const clock of [.04,.26,.76]){
    const rate=columbiaVents(vents,clock,false,renderedHeight)
    melt.updateRegional(vents,clock,rate)
    expect(melt.mesh.visible).toBe(true)
    expect(geometry.drawRange.count).toBeLessThanOrEqual(geometry.index!.count)
    expect(geometry.attributes.position.getX(4)).toBeGreaterThan(5000)
  }
  melt.update(.45,1,'rift')
  expect(geometry.attributes.position.getZ(0)).toBe(z)
  expect(geometry.drawRange.count).toBe(Infinity)
  melt.dispose()
})
