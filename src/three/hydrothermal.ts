import * as THREE from 'three'
import { mulberry32, smoothstep } from '../lib/noise'
import type { Terrain } from './terrain'

const size=256, span=8192, capacity=4800
type Parcel={x:number,y:number,z:number,speed:number,seed:number,age:number}
type Outlet={x:number,z:number,radius:number,along?:number}

/** A parcel represents a swarm of bubbles in accelerated formation time.
 * Surface foam is deposited by arrivals, not by a second vent animation. */
export class Hydrothermal {
  private random=mulberry32(9701)
  private parcels:Parcel[]=[]
  private budget=0
  private fadeTime=0
  private pixels=new Uint8Array(size*size)
  readonly foam=new THREE.DataTexture(this.pixels,size,size,THREE.RedFormat)
  readonly points:THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>
  get activity(){return Math.min(1,this.parcels.length/900)}
  surfaceActivity=0

  constructor(){
    this.foam.magFilter=this.foam.minFilter=THREE.LinearFilter
    this.foam.needsUpdate=true
    const g=new THREE.BufferGeometry()
    g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('aBubble',new THREE.BufferAttribute(new Float32Array(capacity*2),2).setUsage(THREE.DynamicDrawUsage))
    this.points=new THREE.Points(g,new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,
      uniforms:{uScale:{value:1}},
      vertexShader:`
        uniform float uScale;
        attribute vec2 aBubble;
        varying float vAlpha;
        void main(){
          vec4 p=viewMatrix*vec4(position,1.);
          gl_Position=projectionMatrix*p;
          gl_PointSize=clamp(uScale*aBubble.x/max(1.,-p.z),1.,28.);
          vAlpha=aBubble.y*smoothstep(1.,12.,-p.z)*(1.-smoothstep(420.,1150.,-p.z));
        }`,
      fragmentShader:`
        varying float vAlpha;
        void main(){
          vec2 q=gl_PointCoord-.5;
          float r=length(q);
          float rim=smoothstep(.21,.41,r)*(1.-smoothstep(.41,.5,r));
          float glint=exp(-85.*dot(q+vec2(.16,.25),q+vec2(.16,.25)));
          gl_FragColor=vec4(vec3(.36,.74,.91)+glint,vAlpha*(rim*.53+glint*.9+.11*(1.-smoothstep(.25,.5,r))));
        }`,
    }))
    this.points.frustumCulled=false
    this.points.renderOrder=4
    this.points.visible=false
  }

  reset(){
    this.parcels.length=this.budget=this.fadeTime=this.surfaceActivity=0
    this.pixels.fill(0)
    this.foam.needsUpdate=true
    this.points.visible=false
  }

  update(dt:number,sea:number,terrain:Pick<Terrain,'renderedHeight'>,outlets:readonly Outlet[],scale:number,cameraHeight:number){
    // Allocate the bounded particle budget by exposed area. Sample uniformly
    // across each opening rather than concentrating every column on its axis.
    const area=(o:Outlet)=>o.radius*(o.along??o.radius)
    const total=outlets.reduce((sum,o)=>sum+area(o),0)
    this.budget+=dt*Math.min(310,total*.12)
    while(this.budget>=1 && outlets.length){
      this.budget--
      if(this.parcels.length>=capacity) continue
      let pick=this.random()*total
      const source=outlets.find(o=>(pick-=area(o))<=0)??outlets[0]
      const seed=this.random()*6.28
      const angle=this.random()*Math.PI*2,r=Math.sqrt(this.random())
      const x=source.x+Math.sin(angle)*r*source.radius,z=source.z+Math.cos(angle)*r*(source.along??source.radius)
      const y=terrain.renderedHeight(x,z)+1
      if(y<sea-4) this.parcels.push({x,y,z,seed,speed:56+this.random()*39,age:0})
    }
    const g=this.points.geometry
    const visibility=1-smoothstep(-3,6,cameraHeight)
    let count=0,arrivals=0
    this.fadeTime+=dt
    if(this.fadeTime>.09){
      const fade=Math.exp(-this.fadeTime*.32)
      for(let i=0;i<this.pixels.length;i++) this.pixels[i]*=fade
      this.fadeTime=0
      this.foam.needsUpdate=true
    }
    for(const b of this.parcels){
      b.age+=dt
      b.y+=b.speed*dt
      b.x+=dt*(2.6+Math.cos(b.seed)*4+Math.sin(b.age*2+b.seed)*3)
      b.z+=dt*(1+Math.sin(b.seed)*4+Math.cos(b.age*1.7+b.seed)*3)
      if(b.y>=sea){
        if(terrain.renderedHeight(b.x,b.z)>=sea) continue
        arrivals++
        const x=Math.floor((.5+b.x/span)*size),z=Math.floor((.5+b.z/span)*size)
        if(x>0&&z>0&&x<size-1&&z<size-1){
          for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++){
            const k=(z+i)*size+x+j
            this.pixels[k]=Math.min(255,this.pixels[k]+11/(1+5*(i*i+j*j)))
          }
          this.foam.needsUpdate=true
        }
        continue
      }
      this.parcels[count]=b
      g.attributes.position.setXYZ(count,b.x,b.y,b.z)
      g.attributes.aBubble.setXY(count,(.7+b.seed*.28)*(1+.034*b.age),visibility*smoothstep(0,.09,b.age))
      count++
    }
    this.parcels.length=count
    this.surfaceActivity=Math.min(1,this.surfaceActivity*Math.exp(-dt*2.5)+arrivals*.012)
    g.setDrawRange(0,count)
    this.points.visible=visibility>0 && count>0
    this.points.material.uniforms.uScale.value=scale
    g.attributes.position.needsUpdate=g.attributes.aBubble.needsUpdate=true
  }

  dispose(){
    this.points.geometry.dispose()
    this.points.material.dispose()
    this.foam.dispose()
  }
}

export const foamSpan=span
