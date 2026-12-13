import { describe, expect, it } from 'vitest'
import { TYPE_BY_ID, VOLCANO_TYPES, typeDefaults } from './data'
import { fissureTrace, formationHeight, volcanoHeight } from './terrainMath'
import { activeFissures, fissureBudget, fissureFeeds, fissureRunout, fissureSources, fractureLines, fissureSection, riftRelief } from './fissure'

describe('formation', () => {
  it('keeps the dome and growing seamount continuous across the vent',()=>{
    for (const kind of ['dome','submarine'] as const) {
      const type=TYPE_BY_ID[kind],params=typeDefaults(kind)
      for (const p of [.25,.54,.75,1]) {
        const h=formationHeight(type,params,0,0,p)
        for (let i=0;i<16;i++) {
          const a=i*Math.PI/8
          expect(Math.abs(formationHeight(type,params,.01*Math.cos(a),.01*Math.sin(a),p)-h)).toBeLessThan(1)
        }
      }
    }
  })
  it('has a broad crater floor without an angular singularity at the vent', () => {
    const type = TYPE_BY_ID.strato
    const params = typeDefaults(type.id)
    const centre = volcanoHeight(type, params, 0, 0)
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12
      expect(Math.abs(volcanoHeight(type, params, Math.cos(angle) * 0.01, Math.sin(angle) * 0.01) - centre))
        .toBeLessThan(1)
      expect(volcanoHeight(type, params, Math.cos(angle) * type.profile.crater, Math.sin(angle) * type.profile.crater))
        .toBeGreaterThan(centre + 100)
    }
  })
  it('starts at the natural terrain and ends at the finished edifice', () => {
    for (const type of VOLCANO_TYPES) {
      const params = typeDefaults(type.id)
      for (const [x, z] of [[0, 0], [200, 100], [1000, -800], [12000, 0]]) {
        expect(formationHeight(type, params, x, z, 0), type.id).toBe(0)
        expect(formationHeight(type, params, x, z, 1), type.id)
          .toBeCloseTo(volcanoHeight(type, params, x, z), 6)
        expect(Number.isFinite(formationHeight(type, params, x, z, 0.5)), type.id).toBe(true)
      }
    }
  })

  it('builds a caldera before its summit collapses', () => {
    const type = VOLCANO_TYPES.find((item) => item.id === 'caldera')!
    const params = typeDefaults(type.id)
    expect(formationHeight(type, params, 0, 0, 0.56))
      .toBeGreaterThan(formationHeight(type, params, 0, 0, 1))
  })

  it('deposits a stratocone in stages rather than uniformly scaling its final profile', () => {
    const type = TYPE_BY_ID.strato
    const params = typeDefaults(type.id)
    const inner = 1000
    const outer = 3000
    const innerFraction = formationHeight(type, params, inner, 0, 0.4) / volcanoHeight(type, params, inner, 0)
    const outerFraction = formationHeight(type, params, outer, 0, 0.4) / volcanoHeight(type, params, outer, 0)
    expect(innerFraction).toBeGreaterThan(outerFraction)
  })

  it('cuts the active segments but leaves bridges and distant ground intact', () => {
    const type = TYPE_BY_ID.fissure
    const params = typeDefaults(type.id)
    for (const {x,z,start} of fissureSources) {
      expect(formationHeight(type,params,x,z,start)).toBeLessThan(formationHeight(type,params,x+100,z,start))
      expect(volcanoHeight(type,params,x,z)).toBeLessThan(volcanoHeight(type,params,x-60,z))
    }
    for (const z of [-35000,-4000,4000,35000]) expect(volcanoHeight(type,params,fissureTrace(z),z)).toBe(0)
    for (const z of [-810,610,1600]) {
      const x=fissureTrace(z)
      expect(volcanoHeight(type,params,x,z)).toBeCloseTo(volcanoHeight(type,params,x+75,z))
    }
  })

  it('propagates a curtain, then concentrates at sustained outlets',()=>{
    expect(activeFissures(.03)).toHaveLength(0)
    expect(activeFissures(.38).length).toBeGreaterThan(40)
    expect(activeFissures(.68)).toHaveLength(2)
    expect(activeFissures(.85)).toHaveLength(1)
    expect(activeFissures(1)).toHaveLength(0)
    for (const source of activeFissures(.68)) expect(fissureFeeds).toContain(source)
  })

  it('opens the parent before its dry branch and cuts the floor before the banks',()=>{
    const [main,branch]=fractureLines(180)
    const floor=fissureSection(branch.x,180)!
    const bank=fissureSection(branch.x+branch.width*.7,180)!
    expect(main.time).toBeLessThan(branch.time)
    expect(floor.opening).toBe(0)
    expect(riftRelief(floor,branch.time+.012)).toBeLessThan(-5)
    expect(riftRelief(bank,branch.time+.012)).toBe(0)
    expect(riftRelief(bank,1)).toBeLessThan(-5)
  })

  it('splits the field volume across outlets and lengthens sustained channels',()=>{
    const budgets=fissureFeeds.map(feed=>fissureBudget(87,12,feed))
    expect(budgets.reduce((sum,b)=>sum+b.volume,0)).toBeCloseTo(87*12*3600)
    expect(budgets[0].length).toBeGreaterThan(fissureBudget(87,6).length)
    expect(budgets[0].length).toBe(Math.max(...budgets.map(b=>b.length)))
  })

  it('spills over the low bank and stops when a basin cannot drain',()=>{
    const h=(x:number,z:number)=>Math.abs(x-500)*.1+Math.abs(z)*.08
    const path=fissureRunout(h,0,0,2500)
    expect(path.at(-1)!.x).toBeGreaterThan(440)
    expect(Math.max(...path.map(p=>p.x))).toBeLessThan(560)
  })
})
