import { riftValleyAxis, fissures, fractureLines, splays } from './fissure'

// In the regional view the Chief Joseph swarm follows its own NNW strike.
// Keep the rift's angular joints and blind splays, replacing its valley axis
// with staggered blocks. Coordinates here are local, before map projection.
const steps=[0,166,-182,-97,91]
export function regionalFractures(z:number){
  return fractureLines(z).map(line=>{
    const root=line.strength ? z : line.id
    const segment=fissures.findIndex(s=>root>=s.lo && root<=s.hi)
    const branch=splays.find(s=>s.root===line.id)
    const spread=branch ? branch.throwX*(z-branch.root)/(branch.tip-branch.root) : 0
    const x=steps[segment]+(line.x-riftValleyAxis(z))*1.75+spread*.42
    return {...line,segment,x,width:line.width*1.45}
  })
}

export const regionalVents=[[594,487,76,0],[561,458,94,.224],[532,432,62,.719]]
export const plateScale=56000/1024
export const ruptureSpan=6600
export const ruptureWidth=2400
export const activeSegment=(p:number,repeat:boolean)=>repeat || p>=.723 ? 2 : p>=.225 ? 1 : 0
