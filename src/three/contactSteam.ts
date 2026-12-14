import * as THREE from 'three'
import type { AssetLibrary } from './textures'
import type { SmokeLighting } from './smokeLighting'

export interface SteamContact {
  x: number
  y: number
  z: number
  /** Reveal level when lava reaches this water contact. */
  trigger: number
}

/** Localized, short-lived visual steam plumes at lava/water contact points. */
export class ContactSteam {
  private points: THREE.Points | null = null
  private triggers: number[] = []
  private readonly uniforms: Record<string, THREE.IUniform>
  private readonly material: THREE.ShaderMaterial
  private lighting: SmokeLighting | null = null
  private nextBurst=0
  private lastBurst=-Infinity
  private readonly burstSize=18
  private readonly burstSlots=36

  constructor(private group: THREE.Group, assets: AssetLibrary) {
    this.uniforms = {
      ...THREE.UniformsLib.fog,
      uTime: { value: 0 }, uReveal: { value: 0 }, uHeat: { value: 0 },
      uDaylight: { value: 1 },
      uScale: { value: 1200 }, tPuff: { value: assets.puff },
    }
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: true,
      vertexShader: `
        #include <fog_pars_vertex>
        attribute float aSeed;
        attribute float aTrigger;
        attribute float aBirth;
        uniform float uTime;
        uniform float uReveal;
        uniform float uHeat;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          bool transient=aTrigger<0.;
          float age = transient ? (uTime-aBirth-aSeed*.62)/(1.65+aSeed*1.35)
                                : fract(uTime * 0.12 + aSeed * 17.31);
          if(age<0. || age>1. || uReveal<aTrigger){
            vAlpha=0.;gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;return;
          }
          float contactActive = transient ? 1. : smoothstep(aTrigger,min(1.,aTrigger+.06),uReveal);
          float angle = aSeed * 96.0 + age * 2.0;
          float spread = transient ? 6.+age*(13.+aSeed*24.) : 20.0 + age * (100.0 + aSeed * 120.0);
          float lift=transient ? 52.+aSeed*62. : 320.+aSeed*300.;
          vec3 p = position + vec3(cos(angle) * spread, age * lift, sin(angle) * spread);
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          float size=transient ? 24.+age*64. : 70.+age*170.;
          gl_PointSize = min(size * uScale / max(-mvPosition.z, 1.0), 400.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          vAlpha = contactActive * clamp(uHeat, 0.0, 1.0) * sin(age * 3.14159) * 0.12;
        }`,
      fragmentShader: `
        #include <fog_pars_fragment>
        uniform sampler2D tPuff;
        uniform float uDaylight;
        varying float vAlpha;
        void main() {
          vec4 puff = texture2D(tPuff, gl_PointCoord);
          float alpha = puff.a * vAlpha;
          if (alpha < 0.003) discard;
          gl_FragColor = vec4(vec3(0.76, 0.8, 0.82) * (0.65 + puff.r * 0.45), alpha);
          gl_FragColor.rgb *= uDaylight;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    })
  }

  setDaylight(value: number) { this.uniforms.uDaylight.value = this.lighting ? 1 : value }

  setLighting(lighting: SmokeLighting) {
    this.lighting = lighting
    if (this.points) lighting.attach(this.points)
  }

  build(contacts: readonly SteamContact[], melt=false) {
    this.clear()
    if (!contacts.length && !melt) return
    this.triggers = contacts.map(contact => contact.trigger)
    const count = contacts.length * 120+(melt ? this.burstSize*this.burstSlots : 0)
    const positions = new Float32Array(count * 3)
    const seeds = new Float32Array(count)
    const triggers = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      seeds[i] = ((i * 73) % 127) / 127
      if(i>=contacts.length*120){triggers[i]=-1;continue}
      const contact = contacts[Math.floor(i / 120)]
      positions.set([contact.x, contact.y, contact.z], i * 3)
      triggers[i] = contact.trigger
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    geometry.setAttribute('aTrigger', new THREE.BufferAttribute(triggers, 1))
    geometry.setAttribute('aBirth',new THREE.BufferAttribute(new Float32Array(count).fill(-100),1))
    this.points = new THREE.Points(geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = 2
    this.group.add(this.points)
    this.lighting?.attach(this.points)
  }

  /** Small circular buffer; old steam stays where the lava boiled the water. */
  burst(x:number,y:number,z:number) {
    if(!this.points)return
    const {position,aBirth}=this.points.geometry.attributes
    const first=this.triggers.length*120+(this.nextBurst++%this.burstSlots)*this.burstSize
    if(first>=position.count)return
    this.lastBurst=this.uniforms.uTime.value
    for(let i=first;i<first+this.burstSize;i++){
      position.setXYZ(i,x,y,z)
      aBirth.setX(i,this.lastBurst)
    }
    position.needsUpdate=aBirth.needsUpdate=true
  }

  update(time: number, reveal: number, heat: number, scale: number) {
    if(this.points)this.points.visible=this.triggers.length>0 || time-this.lastBurst<3.65
    this.uniforms.uTime.value = time
    this.uniforms.uReveal.value = reveal
    this.uniforms.uHeat.value = heat
    this.uniforms.uScale.value = scale
  }

  clear() {
    this.nextBurst=0
    this.lastBurst=-Infinity
    this.triggers = []
    if (!this.points) return
    this.group.remove(this.points)
    this.points.geometry.dispose()
    this.points = null
  }

  dispose() { this.clear(); this.material.dispose() }

  get audioActivity() {
    const reveal = this.uniforms.uReveal.value as number
    const heat = Math.min(1, Math.max(0, this.uniforms.uHeat.value as number))
    const active = this.triggers.filter(trigger => reveal >= trigger).length
    const recent=Math.max(0,1-(this.uniforms.uTime.value-this.lastBurst)/3)
    return Math.min(1, active / 3+recent*.42) * heat
  }
}
