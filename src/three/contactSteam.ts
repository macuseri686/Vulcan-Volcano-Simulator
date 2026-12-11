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
        uniform float uTime;
        uniform float uReveal;
        uniform float uHeat;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          float age = fract(uTime * 0.12 + aSeed * 17.31);
          float contactActive = smoothstep(aTrigger, min(1.0, aTrigger + 0.06), uReveal);
          float angle = aSeed * 96.0 + age * 2.0;
          float spread = 20.0 + age * (100.0 + aSeed * 120.0);
          vec3 p = position + vec3(cos(angle) * spread, age * (320.0 + aSeed * 300.0), sin(angle) * spread);
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = min((70.0 + age * 170.0) * uScale / max(-mvPosition.z, 1.0), 400.0);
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

  build(contacts: readonly SteamContact[]) {
    this.clear()
    if (!contacts.length) return
    this.triggers = contacts.map(contact => contact.trigger)
    const count = contacts.length * 120
    const positions = new Float32Array(count * 3)
    const seeds = new Float32Array(count)
    const triggers = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const contact = contacts[Math.floor(i / 120)]
      positions.set([contact.x, contact.y, contact.z], i * 3)
      seeds[i] = ((i * 73) % 127) / 127
      triggers[i] = contact.trigger
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    geometry.setAttribute('aTrigger', new THREE.BufferAttribute(triggers, 1))
    this.points = new THREE.Points(geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = 2
    this.group.add(this.points)
    this.lighting?.attach(this.points)
  }

  update(time: number, reveal: number, heat: number, scale: number) {
    this.uniforms.uTime.value = time
    this.uniforms.uReveal.value = reveal
    this.uniforms.uHeat.value = heat
    this.uniforms.uScale.value = scale
  }

  clear() {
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
    return Math.min(1, active / 3) * heat
  }
}
