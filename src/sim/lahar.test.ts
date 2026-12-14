import { describe, expect, it } from 'vitest'
import { laharDimensions, laharProfile, laharRouteSteps, lavaSnowContact, meltCatchment, meltTributary } from './lahar'

describe('snowmelt lahars', () => {
  it('starts runoff after sustained snow contact beyond the hot vent, not on dry rock or isolated snow',()=>{
    const points=Array.from({length:60},(_,i)=>({x:25*i,y:3400-15*i,z:0}))
    expect(lavaSnowContact(points,100,470,()=>0)).toBe(-1)
    expect(lavaSnowContact(points,100,470,x=>x<850 || x===1050 ? .8 : 0)).toBe(-1)
    const pack=(x:number)=>x>=1000 ? .65 : 0
    const i=lavaSnowContact(points,100,470,pack)
    expect(i).toBeGreaterThan(40)
    expect(lavaSnowContact(points,45,470,pack)).toBeGreaterThan(i)
  })
  it('requires retained snow outside the crater and drains feeders downhill into the source', () => {
    const height=(x:number,z:number)=>3900-Math.hypot(x,z)*.65
    const snow=(x:number,z:number)=>Math.abs(z)<400 && x<1300 ? .8 : 0
    expect(meltCatchment(0,470,4600,height,()=>0)).toBeUndefined()
    const outlet=meltCatchment(0,470,4600,height,snow)!
    expect(snow(outlet.x,outlet.z)).toBeGreaterThan(0)
    expect(Math.hypot(outlet.x,outlet.z)).toBeGreaterThan(940)
    for(const side of [-1,1]){
      const path=meltTributary(outlet,side,470,height,snow)
      expect(path.length).toBeGreaterThan(3)
      expect(path.at(-1)).toEqual(outlet)
      for(let i=1;i<path.length;i++){
        expect(path[i].y).toBeLessThan(path[i-1].y)
        expect(snow(path[i-1].x,path[i-1].z)).toBeGreaterThan(0)
      }
    }
  })
  it('accelerates through a chute, then slows and widens on the valley floor', () => {
    const path=Array.from({length:21},(_,i)=>({x:i*70,y:Math.max(0,10-i)*35,z:0}))
    const {arrival,spread}=laharProfile(path)
    expect(arrival[4]-arrival[3]).toBeLessThan(arrival[18]-arrival[17])
    expect(spread[4]).toBeLessThan(spread[18])
    expect(arrival[0]).toBe(0)
    for(let i=1;i<path.length;i++) expect(arrival[i]).toBeGreaterThan(arrival[i-1])
  })
  it('uses a wider, longer runout envelope than a short narrow lava stream', () => {
    const lahar = laharDimensions(3000, 72, .8)
    expect(lahar.length).toBeGreaterThan(3000 * 2)
    expect(lahar.width).toBeGreaterThan(72 * 3)
    expect(laharDimensions(32000, 500, 1).length).toBeLessThanOrEqual(32000)
  })

  it('converges into a drainage valley without borrowing lava direction', () => {
    const height = (x: number, z: number) => 1000 - x * .1 + z * z * .003
    const steps = laharRouteSteps(height, { x: 0, z: 350 }, 5000)
    let next = steps.next()
    expect(next.done).toBe(false)
    while (!next.done) next = steps.next()
    const points = next.value
    expect(points.at(-1)!.x).toBeGreaterThan(3000)
    expect(Math.abs(points.at(-1)!.z)).toBeLessThan(80)
    for (let i = 1; i < points.length; i++) expect(points[i].y).toBeLessThan(points[i - 1].y)
  })

  it('ponds and spills through a shallow hollow instead of ending at the first small dip', () => {
    const height = (x: number, z: number) => 1000 - x * .02 -
      20 * Math.exp(-((x - 300) ** 2 + z * z) / 10000)
    const steps = laharRouteSteps(height, { x: 0, z: 0 }, 3000)
    let next = steps.next()
    while (!next.done) next = steps.next()
    expect(next.value.at(-1)!.x).toBeGreaterThan(2000)
  })
})
