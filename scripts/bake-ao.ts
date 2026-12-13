// Run with `npm run bake:ao`. Each byte is cosine-weighted sky visibility.
// Sample the actual site generator so the procedural island arc, survey
// offsets, and outer terrain blend are all registered in world coordinates.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { ENVIRONMENTS } from '../src/sim/data'
import { registerDem, surveyWindow } from '../src/sim/dem'
import { baseHeight, WORLD_RADIUS } from '../src/sim/terrainMath'
import { AO_SIZE as n } from '../src/sim/terrainAO'

const step=2*WORLD_RADIUS/n
const directions=24
mkdirSync('public/assets/ao',{recursive:true})
for (const env of ENVIRONMENTS) {
  if (process.argv.length>2 && !process.argv.slice(2).includes(env.id)) continue
  if (env.id!=='ocean') {
    const path=`public/assets/dem/${env.id}`
    const meta=JSON.parse(readFileSync(`${path}.json`,'utf8'))
    const bytes=readFileSync(`${path}.bin`)
    const data=new Uint16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2)
    registerDem(env.id,surveyWindow(env.id,{...meta,data}))
  }
  const heights=new Float32Array(n*n)
  for (let z=0;z<n;z++) for (let x=0;x<n;x++) {
    const h=baseHeight(env,(x+.5-n/2)*step,(z+.5-n/2)*step,4600)
    heights[z*n+x]=env.water ? Math.max(h,env.seaLevel) : h
  }
  const blocked=new Float32Array(n*n)
  const slope=new Float32Array(n*n)
  for (let i=0;i<directions;i++) {
    const angle=2*Math.PI*i/directions
    slope.fill(0)
    for (const r of [1,2,3,4,6,8,11,15,21,29,40,56,78,108,150,210]) {
      const dx=Math.round(r*Math.cos(angle)),dz=Math.round(r*Math.sin(angle))
      const inv=1/(step*Math.hypot(dx,dz))
      const offset=dz*n+dx
      for (let z=Math.max(0,-dz);z<n-Math.max(0,dz);z++) {
        const end=(z+1)*n-Math.max(0,dx)
        for (let j=z*n+Math.max(0,-dx);j<end;j++) {
          slope[j]=Math.max(slope[j],(heights[j+offset]-heights[j])*inv)
        }
      }
    }
    // Integral of projected solid angle below the highest horizon, sin²(elevation).
    for (let j=0;j<slope.length;j++) blocked[j]+=slope[j]**2/(1+slope[j]**2)
  }
  const ao=Uint8Array.from(blocked,v=>Math.round(255*(1-v/directions)))
  writeFileSync(`public/assets/ao/${env.id}.bin`,ao)
  console.log(`Baked ${env.id}`)
}
