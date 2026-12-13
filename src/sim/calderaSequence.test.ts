import { describe, expect, it } from 'vitest'
import { calderaEruption, calderaFloorDepth, calderaVentSites, calderaVentDepth, calderaBoundaryPoint, calderaRadius, calderaClearing } from './calderaSequence'
import { TYPE_BY_ID, typeDefaults } from './data'
import { volcanoHeight, formationHeight } from './terrainMath'
import { FORMATION_EVENTS } from './formation'

describe('silicic caldera sequence', () => {
  it('uses one elongated, lobate outline for the rim and all effects', () => {
    const distances=[]
    for(let i=0;i<64;i++) {
      const point=calderaBoundaryPoint(2500,i*Math.PI/32)
      expect(calderaRadius(2500,point.x,point.z)).toBeCloseTo(2500)
      distances.push(Math.hypot(point.x,point.z))
    }
    expect(Math.max(...distances)/Math.min(...distances)).toBeGreaterThan(1.5)
  })
  it('clears fresh floor vegetation during withdrawal and never regrows it during resurgence', () => {
    const floor=calderaBoundaryPoint(2500,.5,.75)
    const outside=calderaBoundaryPoint(2500,.5,1.8)
    expect(calderaClearing(2500,floor.x,floor.z,.40)).toBe(0)
    for(const p of [.59,.7,.9,1]) {
      expect(calderaClearing(2500,floor.x,floor.z,p)).toBe(1)
      expect(calderaClearing(2500,outside.x,outside.z,p)).toBe(0)
    }
  })
  it('withdraws magma before ring-vent opening and delayed subsidence', () => {
    const early=calderaEruption(.15)
    expect(early.withdrawal).toBeGreaterThan(0)
    expect(early.ringVents).toBe(0)
    expect(early.collapse).toBe(0)
    expect(calderaEruption(.4).ringVents).toBeGreaterThan(.9)
    expect(calderaEruption(.4).collapse).toBeGreaterThan(0)
    expect(calderaEruption(1).collapse).toBe(1)
    expect(calderaEruption(1).ringVents).toBe(0)
    expect(calderaEruption(1).currents).toBe(0)
  })
  it('keeps vents inside the caldera, not on a perfect lava-fountain rim', () => {
    expect(calderaVentSites(2500,false)).toHaveLength(1)
    const sites=calderaVentSites(2500,true)
    expect(sites).toHaveLength(4)
    const angles=sites.slice(1).map(p=>Math.atan2(p.z,p.x)).sort((a,b)=>a-b)
    const gaps=angles.map((a,i)=>(angles[i+1]??angles[0]+2*Math.PI)-a)
    expect(Math.max(...gaps)).toBeGreaterThan(3*Math.min(...gaps))
    for (const p of sites) expect(calderaRadius(2500,p.x,p.z)).toBeLessThan(2500*.9)
    expect(FORMATION_EVENTS.caldera.some(e=>e.process==='lava')).toBe(false)
  })
  it('opens a persistent depression beneath each ash source before it emits', () => {
    const t=TYPE_BY_ID.caldera,params=typeDefaults('caldera'),c=t.profile.crater
    calderaVentSites(c,true).forEach(({x,z},i)=>{
      const start=i===0 ? .43 : .59
      expect(calderaVentDepth(c,x,z,start-.05)).toBe(0)
      expect(calderaVentDepth(c,x,z,start)).toBeGreaterThan(200)
      for (const p of [start,.72,.86,1]) {
        const floor=formationHeight(t,params,x,z,p)
        const edge=Array.from({length:12},(_,j)=>{
          const a=j*Math.PI/6,r=i===0 ? 340 : 220
          return formationHeight(t,params,x+r*Math.cos(a),z+r*Math.sin(a),p)
        })
        expect(Math.min(...edge)-floor).toBeGreaterThan(60)
      }
    })
  })
  it('subsides a broad coherent floor without excavating the outer rim', () => {
    const d=(x:number,z:number,damage=.4)=>calderaFloorDepth(2500,760,x,z,damage)
    expect(d(0,0,0)).toBe(0)
    expect(d(0,0)).toBe(380)
    expect(d(1000,0)).toBeCloseTo(d(0,1000))
    const outside=calderaBoundaryPoint(2500,0,1.2)
    expect(d(outside.x,outside.z)).toBe(0)
    for (let i=0;i<=20;i++) expect(d(0,0,i*.02)).toBeCloseTo(i*19)
  })
  it('has no angular spikes at the floor centre throughout collapse', () => {
    const t=TYPE_BY_ID.caldera,params=typeDefaults('caldera')
    for (const p of [.58,.62,.7,.85,.92,1]) {
      const centre=formationHeight(t,params,0,0,p)
      for(let i=0;i<32;i++) {
        const a=i*Math.PI/16,x=Math.cos(a)*.01,z=Math.sin(a)*.01
        expect(Math.abs(formationHeight(t,params,x,z,p)-centre)).toBeLessThan(1)
        expect(Math.abs(volcanoHeight(t,params,x,z)-volcanoHeight(t,params,0,0))).toBeLessThan(1)
      }
    }
    expect(formationHeight(t,params,0,0,.86)).toBeLessThan(formationHeight(t,params,0,0,1))
  })
})
