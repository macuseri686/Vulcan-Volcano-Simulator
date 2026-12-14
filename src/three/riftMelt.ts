import * as THREE from 'three'
import { smoothstep } from '../lib/noise'
import { fissures, fissureTrace, fissureSection } from '../sim/fissure'
import { lavaVertex, lavaFragment } from './lavaSurface'
import type { Terrain } from './terrain'
import type { RegionalVent } from './columbia'

/** A free surface inside the slot. A row starts below the floor and rises
 * toward the lower lip before the channel spills. The terrain clips its sides. */
export class RiftMelt {
  private readonly rows: {x:number,z:number,start:number,end:number}[]=[]
  private readonly strips:{first:number;end:number}[]=[]
  readonly mesh:THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>

  constructor(private terrain:Pick<Terrain,'renderedHeight'>) {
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
      this.strips.push({first,end:this.rows.length})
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
    this.mesh.geometry.setDrawRange(0,Infinity)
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
        pos.setXYZ(i*9+j,x+(j-4)*15,fill>0 && start>0 ? floor-5+(lip-floor+6)*fill-drop : floor-100,z)
      }
    })
    pos.needsUpdate=true
    this.mesh.visible=active
  }

  /** Each stepped rupture owns a disjoint strip. Never interpolate across
   * intact bridges or connect a dry branch to the molten curtain. */
  updateRegional(vents:RegionalVent[],time:number,rate:number){
    this.mesh.visible=vents.length>=2 && rate>0
    if(!this.mesh.visible)return
    const geometry=this.mesh.geometry,pos=geometry.attributes.position
    this.mesh.material.uniforms.uTime.value=time
    geometry.setDrawRange(0,geometry.index!.count)
    let cursor=0
    for(let segment=0;segment<this.strips.length;segment++){
      const {first,end}=this.strips[segment]
      const start=cursor
      while(cursor<vents.length && vents[cursor].segment===segment)cursor++
      const last=cursor-start-1
      if(last<1){
        pos.array.fill(0,first*27,end*27)
        continue
      }
      for(let i=first;i<end;i++){
        const t=(i-first)/(end-first-1),q=t*last,k=Math.min(last-1,Math.floor(q))
        const a=vents[start+k],b=vents[start+k+1],f=q-k
        const z=a.z+(b.z-a.z)*f,x=a.x+(b.x-a.x)*f
        const taper=smoothstep(0,.12,Math.min(t,1-t))
        const width=(37+7*Math.sin(z*.023)+5*Math.sin(z*.078))*taper
        const lip=a.y+(b.y-a.y)*f+11*rate-13*(1-rate)-22*(1-taper)
        for(let j=0;j<=8;j++){
          const side=(j-4)/4
          pos.setXYZ(i*9+j,x+side*width,lip-39*side**4,z)
        }
      }
    }
    pos.needsUpdate=true
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
