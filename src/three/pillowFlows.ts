import * as THREE from 'three'
import { GLSL_NOISE, clamp, smoothstep } from '../lib/noise'
import { rimRadius, tongues, tonguePoint } from '../sim/submarine'
import { lakeSurfaceGeometry, lavaVertex, lavaFragment } from './lavaSurface'
import type { Terrain } from './terrain'

const rows=70, cols=11

/** Connected tongues of basalt. A pressurised toe inflates, splits and
 * freezes behind the front. All vertices are draped on the moving cone. */
export class PillowFlows {
  readonly mesh:THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>
  readonly pool:THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>
  readonly outlets:{x:number,z:number,radius:number}[]=[]
  private paths=tongues.map(flow=>Array.from({length:rows},(_,i)=>{
    const t=i/(rows-1), p=tonguePoint(flow,t)
    const width=(flow.branch ? 21 : 30)*(1+.28*Math.sin(t*31+flow.seed)+.12*Math.cos(t*57))
    return {...p,t,width,dx:-Math.sin(p.angle)*width,dz:Math.cos(p.angle)*width}
  }))

  constructor() {
    const rim=Float32Array.from({length:96},(_,i)=>rimRadius(i*Math.PI/48))
    this.pool=new THREE.Mesh(lakeSurfaceGeometry(rim),new THREE.ShaderMaterial({
      vertexShader:lavaVertex,fragmentShader:lavaFragment,
      uniforms:{...THREE.UniformsLib.fog,uTime:{value:0},uLake:{value:1},uSeed:{value:2},
        uHeat:{value:1},uRadiance:{value:1},uTemperature:{value:1130},uDaylight:{value:1},
        uReveal:{value:1},uBasaltField:{value:1},uWaterline:{value:-1e6}},
      fog:true,
    }))
    this.pool.visible=false
    const geometry=new THREE.BufferGeometry()
    const n=tongues.length*rows*cols
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(n*3),3).setUsage(THREE.DynamicDrawUsage))
    geometry.setAttribute('aSkin',new THREE.BufferAttribute(new Float32Array(n*2),2))
    const indices=[]
    for(let k=0;k<tongues.length;k++) for(let i=0;i<rows-1;i++) for(let j=0;j<cols-1;j++){
      const a=(k*rows+i)*cols+j
      indices.push(a,a+1,a+cols,a+cols,a+1,a+cols+1)
    }
    geometry.setIndex(indices)
    this.mesh=new THREE.Mesh(geometry,new THREE.ShaderMaterial({
      uniforms:{uTime:{value:0}},
      vertexShader:`
        attribute vec2 aSkin;
        varying vec2 vSkin;
        varying vec3 vWorld;
        void main(){
          vWorld=position; vSkin=aSkin;
          gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        uniform float uTime;
        varying vec2 vSkin;
        varying vec3 vWorld;
        ${GLSL_NOISE}
        void main(){
          vec3 n=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
          vec2 p=vWorld.xz*.32;
          float grain=vfbm(p*2.);
          float plate=vfbm(p*.78+grain*.38);
          float seam=1.-smoothstep(.006,.038,abs(plate-.46));
          float exposed=smoothstep(.51,.72,plate+.06*sin(uTime*2.+p.x));
          float light=.36+.64*max(0.,dot(n,normalize(vec3(.5,1.,.2))));
          vec3 basalt=vec3(.044,.054,.067)*light*(.4+grain*1.45)*(.65+.35*vSkin.y);
          float split=1.-smoothstep(.46,.75,vSkin.y);
          float melt=vSkin.x*(.017+seam+.72*exposed+.28*split);
          gl_FragColor=vec4(basalt+vec3(9.,.78,.02)*melt,1.);
        }`,
    }))
    this.mesh.frustumCulled=false
    this.mesh.visible=false
  }

  update(terrain:Pick<Terrain,'renderedHeight'>,p:number,time:number,sea=0) {
    this.outlets.length=0
    const floor=terrain.renderedHeight(0,0)
    // Raise the melt to the lowest saddle as the rim emerges. The opaque
    // surface displaces the ocean in the throat before the floor is dry.
    this.pool.visible=floor>sea-175 && p<1
    if(this.pool.visible){
      let spill=Infinity
      for(let i=0;i<48;i++){
        const angle=i*Math.PI/24,r=rimRadius(angle)
        spill=Math.min(spill,terrain.renderedHeight(r*Math.cos(angle),r*Math.sin(angle)))
      }
      const fill=smoothstep(sea-175,sea-100,floor)*(1-smoothstep(.94,1,p))
      this.pool.position.y=floor-6+fill*(spill-floor+5)
      this.pool.material.uniforms.uTime.value=time
      this.pool.material.uniforms.uRadiance.value=1.35*(1-smoothstep(.93,1,p))
    }
    const g=this.mesh.geometry,pos=g.attributes.position,skin=g.attributes.aSkin
    this.mesh.material.uniforms.uTime.value=time
    let count=0,first=0
    for (let k=0;k<tongues.length;k++) {
      const flow=tongues[k]
      if(p<=flow.start) break
      const age=(p-flow.start)/(flow.end-flow.start)
      if(age>1.68){first=k+1;continue}
      const front=clamp(age*1.25,0,1)
      const path=this.paths[k]
      const tip=path[Math.floor(Math.max(0,front-.06)*(rows-1))]
      if(age<1 && front>.06 && (!flow.branch || front>.36))
        this.outlets.push({x:tip.x,z:tip.z,radius:tip.width*.85})
      for(let i=0;i<rows;i++){
        const {x,z,t,dx,dz,width}=path[i]
        const fork=flow.branch ? smoothstep(.2,.42,t) : 1
        const growth=smoothstep(0,.075,front-t)*fork*(1-smoothstep(.91,1,t))*(1-smoothstep(1,1.68,age))
        const heat=(1-smoothstep(.12,.72,age-t*.8))*growth
        for(let j=0;j<cols;j++){
          const u=2*j/(cols-1)-1, a=x+dx*u, b=z+dz*u
          const bed=terrain.renderedHeight(a,b)
          const crust=Math.sqrt(1-u*u)*(.73+.27*Math.sin(43*t+u*u*2+flow.seed))
          const submerged=1-smoothstep(sea-18,sea,bed)
          const h=width*.74*growth*crust*submerged
          // Sink dormant rows and edges into the ground, never clip the vent
          // with a solid lid or draw pillows hovering over a falling slope.
          const idx=(k*rows+i)*cols+j
          pos.setXYZ(idx,a,Math.min(sea-1,bed+h-1-7*(1-growth*submerged)),b)
          skin.setXY(idx,heat*submerged,crust)
        }
      }
      count++
    }
    const stride=(rows-1)*(cols-1)*6
    g.setDrawRange(first*stride,count*stride)
    pos.needsUpdate=skin.needsUpdate=true
    this.mesh.visible=count>0 && p<1
  }

  dispose() {
    this.pool.geometry.dispose()
    this.pool.material.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
