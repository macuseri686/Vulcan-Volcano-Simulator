import { smoothstep } from '../lib/noise'

// Metres along strike. Short, stepped ruptures with intact bridges between
// them. The first two host the sustained outlets; the others drain early.
export const fissures = [
  { lo:-730, hi:540, offset:0, focus:-155, strength:1, start:.14, end:.96 },
  { lo:690, hi:1460, offset:18, focus:1070, strength:.74, start:.202, end:.74 },
  { lo:-1980, hi:-910, offset:-22, focus:-1300, strength:.58, start:.248, end:.55 },
  { lo:1720, hi:2820, offset:-17, focus:2070, strength:.46, start:.314, end:.51 },
  { lo:-3040, hi:-2260, offset:24, focus:-2680, strength:.38, start:.357, end:.47 },
]

// Angular joints change strike over tens of metres. Continuous between knots.
function joint(z:number,span:number) {
  const i=Math.floor(z/span)
  const a=Math.sin(i*47.23), b=Math.sin((i+1)*47.23)
  return a+(b-a)*(z/span-i)
}

// Smoothed cross-valley elevation minima in the recentered SRTM window.
const floorAxis=[[-3400,1000],[-2600,910],[-2200,720],[-1550,385],[-940,205],
  [-410,35],[100,0],[425,-195],[730,-235],[1200,-186],[1660,203],
  [2190,445],[2600,578],[3000,453],[3550,116]]
function axis(z:number) {
  for (let i=1;i<floorAxis.length;i++) {
    const [a,x]=floorAxis[i-1], [b,y]=floorAxis[i]
    if (z<=b) return x+(y-x)*Math.max(0,(z-a)/(b-a))
  }
  return floorAxis[floorAxis.length-1][1]
}
export { axis as riftValleyAxis }

// UCERF3 UCF_32: (-120.560890,36.002647) to (-120.300046,35.751982).
// Project longitude at Parkfield latitude; world +z points south. Translate
// each cross-section intact so all splays, bank offsets and clocks agree.
const parkfieldStrike=.260844*111320*Math.cos(35.9*Math.PI/180)/(.250665*111132)
export function traceShift(z:number,site?:string) {
  return site==='fault' ? parkfieldStrike*z-axis(z) : 0
}

export function fissureTrace(z:number,site?:string) {
  const offset = fissures.find(s=>z>=s.lo && z<=s.hi)?.offset ?? 0
  return offset + axis(z) + traceShift(z,site) + 26*joint(z,136) + 11*joint(z,43) + 4*joint(z,17)
}

export const eruptionRiftTime=(t:number)=>fissures[0].start+(1-fissures[0].start)*t
export const riftFlowPhase=(p:number)=>(p-fissures[0].start)/(1-fissures[0].start)

function closing(s:typeof fissures[number],distance:number) {
  return Math.min(s.end,.455+.20*s.strength-distance*.00021+.04*Math.sin(distance*.068))
}

// Most tension cracks do not reach magma. Splits start on the parent
// fracture, turn onto a different joint set and die out in a blind tip.
export const splays = [
  [ -98,  632,-335], [ 235,  714, 258], [-325, -877, 405],
  [-505, -985,-225], [ 856, 1580,-346], [1190,1725,309],
  [-1160,-1850,-408], [-1530,-2180,295], [1920,2560,366],
  [2310,3080,-283], [-2530,-3210,340],
].map(([root,tip,throwX])=>{
  const parent=fissures.find(s=>root>=s.lo && root<=s.hi)!
  const start=ruptureTime(parent,root)+.016
  return {root,tip,throwX,start,x:fissureTrace(root)-axis(root)}
})

function ruptureTime(s:typeof fissures[number],z:number) {
  return s.start-.126+Math.abs(z-s.focus)*.000163
}

// Include the last branch tip and the time for its outer bank to settle.
const branchTravel=.142
const bankDelay=.026
const settlement=.052
export const ruptureEnd=Math.max(
  ...fissures.map(s=>Math.max(ruptureTime(s,s.lo),ruptureTime(s,s.hi))),
  ...splays.map(b=>b.start+branchTravel),
)+bankDelay+settlement

export function fractureLines(z:number,site?:string) {
  const lines=[]
  for (const s of fissures) {
    if (z<s.lo || z>s.hi) continue
    const distance=Math.abs(z-s.focus)
    const focus=Math.exp(-((distance/155)**2))
    const end=closing(s,distance)
    lines.push({ id:s.focus, x:fissureTrace(z,site), time:ruptureTime(s,z),
      width:32+15*focus+7*joint(z,61)+Math.abs(z)*.007,
      taper:smoothstep(0,120,Math.min(z-s.lo,s.hi-z)),
      focus, strength:s.strength, opening:s.start+distance*.00009,
      end:end+(s.end-end)*(1-smoothstep(18,54,distance)) })
  }
  for (const b of splays) {
    const t=(z-b.root)/(b.tip-b.root)
    if (t<0 || t>1) continue
    const dz=z-b.root
    lines.push({id:b.root,x:b.x+axis(z)+traceShift(z,site)+b.throwX*(t+.08*Math.sin(t*5))*.64+18*joint(dz,90)+6*joint(dz,32),
      time:b.start+t*branchTravel,width:(21+Math.abs(z)*.006)*(1-.45*t),
      taper:1-smoothstep(.65,1,t),focus:0,strength:0,opening:0,end:0})
  }
  return lines
}

// Representative failure sites along the advancing tips. Keep dust, stereo
// fracture transients and settling rock tied to the same geological clock.
export const ruptureEvents=Array.from({length:86},(_,i)=>-3170+i*73+joint(i,1)*24)
  .flatMap(z=>fractureLines(z).filter(line=>line.taper>.55).map(line=>({
    x:line.x,z,time:line.time+.014,strength:.4+.5*line.strength,
    reopening:line.opening || Infinity,
  }))).sort((a,b)=>a.time-b.time)

export function fissureSection(x:number,z:number,site?:string) {
  x-=traceShift(z,site)
  if (Math.abs(z)>3300 || Math.abs(x)>1700 || Math.abs(x-axis(z))>640) return
  let result
  let best=Infinity
  for (const line of fractureLines(z)) {
    const dx=x-line.x
    const d=Math.abs(dx)/line.width
    if (d>3.5 || d>=best || line.taper<.001) continue
    const {time,taper,focus,strength,opening,end}=line
    // Leave shelves of broken rock above the darker inner slot.
    const cut=taper*(.82*(1-smoothstep(.54,.89,d))+.18*(1-smoothstep(.83,1.18,d)))
    const apron=taper*(1-smoothstep(.76,strength ? 1.68 : 1.23,d))
    const rough=1+.18*joint(z+dx*.5,38)+.12*joint(z-dx,15)
    const side=dx>0 ? .59-.51*focus : 1
    const ridge=Math.exp(-(((d-1.41)/.73)**2))
    const banks=apron*rough*side*ridge*(strength ? 5+28*focus*strength : 1)
    const depth=(strength ? 46+focus*16 : 32)*rough*cut
    const onset=time+Math.min(1,d)*bankDelay
    result={apron,cut,opening,end,banks,depth,onset,time}
    best=d
  }
  return result
}

export type RiftSection=NonNullable<ReturnType<typeof fissureSection>>

export function riftRelief(s:RiftSection,p:number) {
  // A narrow incision is followed by lateral wall failure, then spatter.
  const split=smoothstep(s.onset,s.onset+.012,p)
  const settle=smoothstep(s.onset+.009,s.onset+settlement,p)
  const build=s.opening ? smoothstep(s.opening,s.opening+.36,p) : settle
  return -s.depth*(.36*split+.64*settle)+s.banks*build
}

export function riftBlock(x:number,z:number,site?:string) {
  x-=traceShift(z,site)
  if (Math.abs(z)>3600 || Math.abs(x)>2000) return 0
  // Shallow, fault-bounded subsidence over the dike precedes eruption.
  const across=x-axis(z)
  const block=(1-smoothstep(290,510,Math.abs(across+65*Math.sin(z*.003))))*
    (1-smoothstep(2650,3600,Math.abs(z)))
  return -9*block
}

export function fissureHeight(x:number,z:number,p:number,site?:string) {
  if(site==='columbia') return 0 // Regional sheets replace the local rift model.
  const graben=riftBlock(x,z,site)*smoothstep(.015,.24,p)
  const section=fissureSection(x,z,site)
  return graben+(section ? riftRelief(section,p) : 0)
}

// A propagating curtain becomes intermittent and finally focuses at a few
// outlets. See USGS Volcano Watch, "Getting in the (rift) zone" (2019).
export const fissureSources=fissures.flatMap(s=>{
  const points=[]
  for (let i=-12;i<=12;i++) {
    const z=s.focus+i*59+Math.sin(i*5.3)*13
    if (z<s.lo+85 || z>s.hi-85) continue
    const distance=Math.abs(z-s.focus)
    const start=s.start+distance*.00009
    const end=i===0 ? s.end : closing(s,distance)
    if (end>start+.025) points.push({x:fissureTrace(z),z,start,end,focus:s.focus,principal:i===0,strength:s.strength})
  }
  return points
})

export function activeFissures(progress:number,site?:string) {
  return fieldAt(site).sources.filter(v=>progress>=v.start && progress<v.end)
}

export const fissureFeeds=fissureSources.filter(v=>v.principal ||
  (Math.abs(v.z-v.focus)>295 && Math.abs(v.z-v.focus)<385 && v.end-v.start>.16))
  .sort((a,b)=>a.start-b.start)

// One field-wide supply, shared by the outlets. Sustained vents capture
// progressively more of the discharge as the short-lived curtains close.
function feedWeight(v:typeof fissureFeeds[number]) {
  return (v.end-v.start)**2*v.strength*(v.principal ? 1 : .25)
}
const totalWeight=fissureFeeds.reduce((sum,v)=>sum+feedWeight(v),0)
export function fissureBudget(rate:number,hours:number,feed=fissureFeeds[0]) {
  const volume=rate*3600*hours*feedWeight(feed)/totalWeight
  // Illustrative deposited cross section, including levees and breakouts.
  // Scale width with supply rather than extending every thread equally.
  const width=Math.max(18,Math.sqrt(rate)*(4+12*(feed.end-feed.start)))
  const length=volume/(width*3.5)
  return {volume,width,length}
}

// Retain a stable sample of weaker gas outlets between the main vents.
export const fissureGas=fissureSources.filter((v,i)=>v.principal || i%3===0)

const original={sources:fissureSources,gas:fissureGas,feeds:fissureFeeds,events:ruptureEvents}
function parkfield<T extends {x:number,z:number}>(point:T) {
  return {...point,x:point.x+traceShift(point.z,'fault')}
}
const california={sources:fissureSources.map(parkfield),gas:fissureGas.map(parkfield),
  feeds:fissureFeeds.map(parkfield),events:ruptureEvents.map(parkfield)}
export function fieldAt(site?:string) { return site==='fault' ? california : original }

// When the steepest path stalls, try a shallow connected saddle. Check
// progressively higher pond levels, never crossing an earlier channel.
function escapeHollow(height:(x:number,z:number)=>number,path:{x:number,z:number}[],low:number,head:number) {
  const origin=path[path.length-1]
  const blocked=path.slice(0,-4)
  const step=26
  for (const level of [low+2,low+head]) {
    const queue=[{...origin,parent:-1,i:0,j:0}]
    const seen=new Set([0])
    for (let k=0;k<queue.length;k++) {
      const p=queue[k]
      for (const [di,dj] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const i=p.i+di,j=p.j+dj,key=i*64+j
        if (seen.has(key) || i*i+j*j>14*14) continue
        const x=origin.x+i*step,z=origin.z+j*step
        if (height((p.x+x)/2,(p.z+z)/2)>level) continue
        seen.add(key)
        const bed=height(x,z)
        if (bed>level || blocked.some(q=>(q.x-x)**2+(q.z-z)**2<75**2)) continue
        if (bed<low-1) {
          const outlet=[{x,z}]
          for (let a=k;a>0;a=queue[a].parent) outlet.push({x:queue[a].x,z:queue[a].z})
          return outlet.reverse()
        }
        queue.push({x,z,i,j,parent:k})
      }
    }
  }
}

/** Spill through the lower bank, then follow local fall rather than the
 * radial slope of an imaginary summit. A small head can fill hollows but
 * cannot climb out of a deep basin or reverse back over the channel. */
export function fissureRunout(height:(x:number,z:number)=>number, x:number,z:number, length:number, initialBearing?:number) {
  const path=[{x,z}]
  const step=26
  let bearing=initialBearing??0, best=Infinity
  if(initialBearing===undefined) for (const side of [0,Math.PI]) for (let i=-4;i<=4;i++) {
    const angle=side+i*.22
    const h=(r:number)=>height(x+r*Math.cos(angle),z+r*Math.sin(angle))
    const score=Math.max(h(30),h(60),h(90))*.6+h(180)*.4
    if (score<best) { best=score; bearing=angle }
  }
  let low=Infinity
  for (let distance=step;distance<=length;distance+=step) {
    let next=bearing
    if (distance>104) {
      let score=Infinity
      for (let j=-4;j<=4;j++) {
        const a=bearing+j*.23
        const dx=Math.cos(a)*step,dz=Math.sin(a)*step
        const value=height(x+dx,z+dz)*.65+height(x+dx*3,z+dz*3)*.35+j*j*.17
        if (value<score) { score=value; next=a }
      }
    }
    bearing=next
    x+=Math.cos(next)*step
    z+=Math.sin(next)*step
    const y=height(x,z)
    if (y>low+5 || path.some((p,i)=>i<path.length-4 && (p.x-x)**2+(p.z-z)**2<80**2)) {
      if (length-distance<step*4) break
      const spill=escapeHollow(height,path,low,Math.min(12,5+(length-distance)/500))
      if (!spill) break
      path.push(...spill.slice(0,1+Math.floor((length-distance)/step)))
      const last=path[path.length-1],prev=path[path.length-2]
      x=last.x; z=last.z
      bearing=Math.atan2(z-prev.z,x-prev.x)
      low=height(x,z)
      distance+=(spill.length-1)*step
      continue
    }
    if (distance>=104) low=Math.min(low,y)
    path.push({x,z})
  }
  return path
}
