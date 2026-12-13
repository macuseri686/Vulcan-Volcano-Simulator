import * as THREE from 'three'
import { smoothstep } from '../lib/noise'
import { fissures, fissureTrace, fissureSection } from '../sim/fissure'
import { lavaVertex, lavaFragment } from './lavaSurface'
import type { Terrain } from './terrain'

/** A free surface inside the slot. A row starts below the floor and rises
 * toward the lower lip before the channel spills. The terrain clips its sides. */
export class RiftMelt {
  private readonly rows: {x:number,z:number,start:number,end:number}[]=[]
  readonly mesh:THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>

  constructor(private terrain:Terrain) {
    const positions:number[]=[],uv:number[]=[],indices:number[]=[]
    for (const s of fissures) {
      const first=this.rows.length
      for (let z=s.lo+65;z<s.hi-65;z+=9) {
        const x=fissureTrace(z), section=fissureSection(x,z)!
        const base=positions.length/3
        if (this.rows.length>first) for (let j=0;j<8;j++) {
          const a=base+j
          indices.push(a-9,a,a+1,a-9,a+1,a-8)
        }
        this.rows.push({x,z,start:section.opening,end:section.end})
        for (let j=0;j<=8;j++) {
          positions.push(x+(j-4)*15,0,z)
          uv.push(j/8,.5)
        }
      }
    }
    const geo=new THREE.BufferGeometry()
    const count=positions.length/3
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2))
    geo.setAttribute('normal',new THREE.Float32BufferAttribute(positions.map((_,i)=>i%3===1 ? 1 : 0),3))
    for (const key of ['aPhase','aSupplyEnd','aShore']) geo.setAttribute(key,new THREE.BufferAttribute(new Float32Array(count),1))
    geo.setIndex(indices)
    this.mesh=new THREE.Mesh(geo,new THREE.ShaderMaterial({
      vertexShader:lavaVertex,fragmentShader:lavaFragment,fog:true,
      uniforms:{...THREE.UniformsLib.fog,uTime:{value:0},uLake:{value:0},uHeat:{value:1},
        uReveal:{value:1},uTemperature:{value:1170},uRadiance:{value:1},uDaylight:{value:1},
        uBasaltField:{value:1},uSeed:{value:4},uWaterline:{value:-1e6}},
    }))
    this.mesh.frustumCulled=false
    this.mesh.visible=false
  }

  update(p:number,time:number,site?:string) {
    const pos=this.mesh.geometry.attributes.position
    this.mesh.material.uniforms.uTime.value=time
    let active=false
    this.rows.forEach(({z,start,end},i)=>{
      const x=fissureTrace(z,site)
      const fill=smoothstep(start,start+.03,p)*(1-smoothstep(end-.02,end+.035,p))
      const floor=this.terrain.renderedHeight(x,z)
      let lip=floor
      if (fill>0 && start>0) {
        active=true
        let left=floor,right=floor
        for (let d=15;d<=75;d+=15) {
          left=Math.max(left,this.terrain.renderedHeight(x-d,z))
          right=Math.max(right,this.terrain.renderedHeight(x+d,z))
        }
        lip=Math.min(left,right)
      }
      for (let j=0;j<=8;j++) {
        const drop=Math.pow((j-4)/4,6)*32
        pos.setXY(i*9+j,x+(j-4)*15,fill>0 && start>0 ? floor-5+(lip-floor+6)*fill-drop : floor-100)
      }
    })
    pos.needsUpdate=true
    this.mesh.visible=active
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
