import * as THREE from 'three'
import { fissureGas } from '../sim/fissure'
import type { AssetLibrary } from './textures'
import { clamp, mulberry32, smoothstep } from '../lib/noise'
import { makeSmokeNoise, smokeVolumeFragment, smokeVolumeVertex } from './smokeVolume'

/**
 * Depth-sorted volumetric billows. A bounded instance budget replaces tens of
 * thousands of flat dots; each parcel integrates density and sunlight in 3D.
 */
export class Plume {
  points: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private uniforms: Record<string, THREE.IUniform>
  private material: THREE.ShaderMaterial
  private readonly noise = makeSmokeNoise()
  private readonly seeds: Float32Array
  private readonly centres: Float32Array
  private readonly sizes: Float32Array
  private readonly ages: Float32Array
  private readonly densities: Float32Array
  private readonly rotations: Float32Array
  private readonly order: number[]
  private readonly depths: Float32Array
  private vents: THREE.Vector3[] = []
  private ventMergeHeight = 0
  private riftTime?: number
  private activeCount: number
  intensity = 0
  /** Column height held for the current emission session. A plume must never
   * retract: we keep the tallest height so smoke dissipates (density fades)
   * instead of sucking back into the vent when the source dies. */
  private colHeight = 0

  constructor(assets: AssetLibrary, private capacity = 768) {
    void assets
    this.activeCount = capacity
    const random = mulberry32(1947)
    this.seeds = Float32Array.from({ length: capacity * 4 }, random)
    this.centres = new Float32Array(capacity * 3)
    this.sizes = new Float32Array(capacity)
    this.ages = new Float32Array(capacity)
    this.densities = new Float32Array(capacity)
    this.rotations = new Float32Array(capacity)
    this.depths = new Float32Array(capacity)
    this.order = Array.from({ length: capacity }, (_, i) => i)
    const quad = new THREE.PlaneGeometry(1, 1)
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setIndex(quad.index!.clone())
    geometry.setAttribute('position', quad.getAttribute('position').clone())
    geometry.setAttribute('uv', quad.getAttribute('uv').clone())
    quad.dispose()
    for (const [name, size] of [
      ['aCenter', 3], ['aSize', 1], ['aDensity', 1], ['aAge', 1], ['aRotation', 1], ['aSeed', 1],
    ] as const)
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size)
        .setUsage(THREE.DynamicDrawUsage))
    geometry.instanceCount = capacity
    this.uniforms = {
      ...THREE.UniformsLib.fog,
      uTime: { value: 0 }, uSteam: { value: 0 }, uDark: { value: 0.7 },
      uSunColor: { value: new THREE.Color(0xffe6c2) },
      uSunView: { value: new THREE.Vector3(0.4, 0.7, 0.6) },
      uSteps: { value: 8 }, tNoise: { value: this.noise },
      uHeight: { value: 8000 }, uSpread: { value: 3200 }, uVentY: { value: 2000 },
    }
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.NormalBlending, fog: true,
      vertexShader: smokeVolumeVertex, fragmentShader: smokeVolumeFragment,
    })
    this.points = new THREE.Mesh(geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = 3
  }

  setQuality(quality: string) {
    this.activeCount = Math.min(this.capacity, quality === 'balanced' ? 384 : quality === 'high' ? 576 : 768)
    this.points.geometry.instanceCount = this.activeCount
    this.uniforms.uSteps.value = quality === 'balanced' ? 4 : quality === 'high' ? 6 : 8
    this.order.length = this.activeCount
    for (let i = 0; i < this.activeCount; i++) this.order[i] = i
  }

  setIntensity(v: number) {
    this.intensity = clamp(v, 0, 1.2)
    this.points.visible = this.intensity > 0
  }

  setVents(vents: readonly THREE.Vector3[], baseY: number, mergeHeight = 0, riftTime?:number) {
    this.riftTime=riftTime
    this.vents = vents.map(vent => new THREE.Vector3(vent.x, vent.y - baseY, vent.z))
    this.ventMergeHeight = mergeHeight
  }

  debug() {
    return {
      height: Math.round(this.uniforms.uHeight.value),
      spread: Math.round(this.uniforms.uSpread.value),
      ventY: Math.round(this.uniforms.uVentY.value),
      intensity: +this.intensity.toFixed(2), billows: this.activeCount,
    }
  }

  update(
    time: number, height: number, ventY: number, steam: number, dark: number,
    wind: number, windDir: THREE.Vector2, sunColor: THREE.Color, scale: number,
    sunView: THREE.Vector3, widthScale = 1, camera?: THREE.Camera, mouthRadius = 0,
  ) {
    void scale // Billboards are sized in world space, not hardware-limited points.
    height = Math.max(120, height)
    // Hold the column height for the session so the plume never retracts when
    // the source weakens; smoke then dissipates (density fades) instead of
    // sucking back down. Reset only when fully idle, ready for a new eruption.
    if (this.intensity <= 0.001) this.colHeight = 0
    else this.colHeight = Math.max(this.colHeight, height)
    if (this.intensity > 0.001) height = this.colHeight
    const spread = height * 0.4
    this.uniforms.uTime.value = time
    this.uniforms.uHeight.value = height
    this.uniforms.uSpread.value = spread
    this.uniforms.uVentY.value = ventY
    this.uniforms.uSteam.value = steam
    this.uniforms.uDark.value = dark
    this.uniforms.uSunColor.value.copy(sunColor)
    this.uniforms.uSunView.value.copy(sunView)
    const view = camera?.matrixWorldInverse.elements
    if (!this.points.visible) return
    for (let i = 0; i < this.activeCount; i++) {
      const a = this.seeds[i * 4], b = this.seeds[i * 4 + 1]
      const c = this.seeds[i * 4 + 2], d = this.seeds[i * 4 + 3]
      const age = (time * (0.025 + d * 0.014) + a) % 1
      const cap = smoothstep(0.66, 0.96, age)
      const gas=this.riftTime!==undefined ? fissureGas[i%fissureGas.length] : undefined
      const buoyancy=gas ? (.32+.68*gas.strength)*(gas.principal ? 1 : .36+.26*b) : 1
      const rise = height * buoyancy * (0.92 * age ** 0.82 + 0.08 * age)
      const angle = b * Math.PI * 2 + time * 0.035 + age * 2.0
      const vortex = Math.sin(age * 18 - time * 0.19)
      const columnEnvelope = (height * 0.008 + spread * age ** 0.85 * 0.30 +
        cap * spread * 0.43) * widthScale
      // Ash entrains across the crater mouth, not just the molten vent.
      // Keep that footprint through the basal billows, then hand back to
      // the existing expanding column without widening the umbrella.
      const mouthEnvelope = mouthRadius > 0
        ? mouthRadius * (1 - smoothstep(mouthRadius * 2, mouthRadius * 6, rise))
        : 0
      const basalEnvelope = this.ventMergeHeight>0
        ? this.ventMergeHeight*.10*(1-smoothstep(.02,.20,age)) : 0
      const envelope = Math.max(columnEnvelope, mouthEnvelope, basalEnvelope)
      // Fill the column, not a ring around an empty core. Correlated rolling
      // vortices carry groups of parcels outward into entraining lobes.
      const radius = Math.sqrt(c) * envelope *
        (1 + 0.21 * Math.sin(angle * 3 + age * 19 - time * 0.13))
      const shear = gas ? age**1.4*(wind/60)*height*(.85+.55*d) : age ** 2.2 * (wind / 60) * height * 0.085
      // Silicic ring vents are subordinate low ash sources beneath a primary
      // column, not equal-height smokestacks bent into an artificial arch.
      const secondary = this.ventMergeHeight>0 && this.vents.length>1 && i%4===0
      const sector = secondary ? 1+Math.floor(i/4)%(this.vents.length-1) : 0
      const vent = this.ventMergeHeight>0
        ? this.vents[sector]
        : this.vents[i % Math.max(1, this.vents.length)]
      const ventWeight = this.ventMergeHeight>0 && !secondary
        ? 1-smoothstep(this.ventMergeHeight*.5,this.ventMergeHeight*2,rise) : 1
      const x = (vent?.x ?? 0)*ventWeight + Math.cos(angle) * radius +
        Math.sin(age * 13 - time * 0.16) * envelope * 0.22 + windDir.x * shear
      const y = ventY + (vent?.y ?? 0)*ventWeight + rise + vortex * envelope * 0.18 +
        cap * height * (0.035 + (c - 0.5) * 0.08)
      const z = (vent?.z ?? 0)*ventWeight + Math.sin(angle) * radius +
        Math.cos(age * 11 - time * 0.13) * envelope * 0.20 + windDir.y * shear
      this.centres[i*3]=x
      this.centres[i*3+1]=y
      this.centres[i*3+2]=z
      this.ages[i] = age
      this.sizes[i] = Math.max(height, 1500) * 0.047 * (0.65 + d * 0.8) *
        (0.72 + age * 1.7) * (0.35 + smoothstep(0.01, 0.12, age) * 0.65)
      this.densities[i] = this.intensity * (0.68 + d * 0.50) *
        smoothstep(0, 0.045, age) * (1 - smoothstep(0.88, 1, age)) *
        smoothstep(0, 0.12, this.intensity) * (0.6 + smoothstep(0, 0.12, age) * 0.4) *
        (secondary ? (sector===1 ? .83 : sector===2 ? .38 : .59)*(1-smoothstep(.10,.28,age)) : 1)
      if (gas && this.riftTime!==undefined) {
        const emitted=this.riftTime-age*.15
        this.densities[i]*=gas.strength*(gas.principal ? 2.4 : .75)*smoothstep(gas.start-.02,gas.start+.02,emitted)*
          (1-smoothstep(gas.end,gas.end+.07,emitted))
      }
      this.rotations[i] = b * Math.PI * 2 + vortex * 0.35 + time * (d - 0.5) * 0.05
      this.depths[i] = view ? view[2] * x + view[6] * y + view[10] * z + view[14] : -y
    }
    // Back-to-front composition preserves surface lobes instead of flattening
    // the near and far sides into a single monochrome column.
    this.order.sort((a, b) => this.depths[a] - this.depths[b])
    const attributes = this.points.geometry.attributes
    for (let j = 0; j < this.activeCount; j++) {
      const i = this.order[j]
      attributes.aCenter.setXYZ(j, this.centres[i * 3], this.centres[i * 3 + 1], this.centres[i * 3 + 2])
      attributes.aSize.setX(j, this.sizes[i])
      attributes.aDensity.setX(j, this.densities[i])
      attributes.aAge.setX(j, this.ages[i])
      attributes.aRotation.setX(j, this.rotations[i])
      attributes.aSeed.setX(j, this.seeds[i * 4 + 3])
    }
    for (const name of ['aCenter', 'aSize', 'aDensity', 'aAge', 'aRotation', 'aSeed'])
      this.points.geometry.getAttribute(name).needsUpdate = true
  }

  dispose() {
    this.points.geometry.dispose()
    this.material.dispose()
    this.noise.dispose()
  }
}
