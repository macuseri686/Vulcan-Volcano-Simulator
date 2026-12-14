import * as THREE from 'three'
import type { EnvironmentDef } from '../sim/data'
import type { AssetLibrary } from './textures'
import type { Terrain } from './terrain'
import { createOceanGeometry } from './oceanGeometry'
import { Tsunami } from './tsunami'
import { makeShoreField } from '../sim/shoreField'
import { OCEAN_VERTEX, OCEAN_FRAGMENT } from './oceanShader'
import { createTsunamiGeometry } from './tsunamiGeometry'
import { Hydrothermal } from './hydrothermal'

const MASK_N = 1024
const MASK_EXTENT = 34000

function shoreTexture(data:Float32Array) {
  const mask=new THREE.DataTexture(data,MASK_N,MASK_N,THREE.RGBAFormat,THREE.FloatType)
  mask.magFilter=mask.minFilter=THREE.LinearFilter
  mask.needsUpdate=true
  return mask
}

/** One coherent ocean surface, shared by swells, surf and tsunami shoaling. */
export class Water {
  readonly gas=new Hydrothermal()
  mesh: THREE.Mesh
  /** Nearest wet ground to the vent, measured when the shared depth mask builds. */
  waveStartRadius = 1100
  private uniforms: Record<string, THREE.IUniform>
  private mask: THREE.DataTexture
  private nextMask?: THREE.DataTexture
  private readonly tsunami: Tsunami
  private readonly waveSurface: THREE.Mesh

  constructor(assets: AssetLibrary, private terrain: Terrain) {
    this.mask = shoreTexture(new Float32Array(MASK_N * MASK_N * 4))
    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0,1,0) },
      uSunColor: { value: new THREE.Color(0xffe8c8) },
      uDeep: { value: new THREE.Color(0x103041) },
      uShallow: { value: new THREE.Color(0x2c6668) },
      uSky: { value: new THREE.Color(0x9fc2d6) },
      uSkyTop: { value: new THREE.Color(0x376d97) },
      uFog: { value: new THREE.Color(0xa9c0cd) },
      uFogDensity: { value: 0.00005 },
      uCam: { value: new THREE.Vector3() },
      uCameraHeight: { value: 1000 },
      uClosedVent: { value: 0 },
      tNormal: { value: assets.waterNormal },
      tMask: { value: this.mask },
      tBubbles: { value: this.gas.foam },
      uExtent: { value: MASK_EXTENT },
      uRegional: { value: 0 },
      uRegionalTime: { value: 0 },
      tRegionalCoast: { value: null },
      uMaskTexel: { value: 1 / MASK_N },
      uWind: { value: new THREE.Vector2(1,0.3) },
      uWave: { value: new THREE.Vector4(0,0,-1,0) },
      tPanorama: { value: null },
      uHasPanorama: { value: 0 },
      uDaylight: { value: 1 },
      uSkyWeather: { value: 0 },
    }
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: OCEAN_VERTEX, fragmentShader: OCEAN_FRAGMENT,
    })
    this.mesh = new THREE.Mesh(createOceanGeometry(),material)
    this.tsunami = new Tsunami(this.uniforms,assets)
    this.mesh.add(this.tsunami.group)
    this.waveSurface = new THREE.Mesh(createTsunamiGeometry(),new THREE.ShaderMaterial({
      uniforms: this.uniforms, defines: { TSUNAMI_PATCH: 1 },
      transparent: true, depthWrite: false, vertexShader: OCEAN_VERTEX, fragmentShader: OCEAN_FRAGMENT,
    }))
    this.waveSurface.frustumCulled = false
    this.waveSurface.renderOrder = 1
    this.waveSurface.visible = false
    this.mesh.add(this.waveSurface)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 1
    this.terrain.linkShore({
      tShoreField: this.uniforms.tMask, uShoreExtent: this.uniforms.uExtent,
      uShoreTexel: this.uniforms.uMaskTexel, uShoreTime: this.uniforms.uTime,
    })
  }

  linkSky(uniforms: Record<string, THREE.IUniform>) {
    this.uniforms.tPanorama = uniforms.uPanorama
    this.uniforms.uHasPanorama = uniforms.uHasPanorama
    this.uniforms.uDaylight = uniforms.uDaylight
    this.uniforms.uSkyWeather = uniforms.uWeather
  }

  setEnvironment(env: EnvironmentDef, rebuildMask = true) {
    this.uniforms.uRegional.value=env.id==='columbia' ? 1 : 0
    this.uniforms.tRegionalCoast.value=env.id==='columbia' ? this.terrain.regionalCoast : null
    this.gas.reset()
    this.mesh.visible = env.water
    this.mesh.position.y = env.seaLevel
    this.uniforms.uFog.value.set(env.fogColor)
    this.uniforms.uFogDensity.value = env.fogDensity
    this.uniforms.uDeep.value.set(env.id === 'coast' ? 0x143844 : 0x103041)
    this.uniforms.uShallow.value.set(env.id === 'coast' ? 0x2f7370 : 0x1f5c68)
    if (env.water && rebuildMask) this.buildMask(env)
    if (!env.water) this.setWave(0,0,-1,0)
  }

  setClosedVent(closed:boolean){
    this.uniforms.uClosedVent.value=closed ? 1 : 0
  }

  stageMask(renderer:THREE.WebGLRenderer, field?:Float32Array) {
    this.nextMask?.dispose()
    this.nextMask=field ? shoreTexture(field) : undefined
    if (this.nextMask) renderer.initTexture(this.nextMask)
  }

  buildMask(env: EnvironmentDef, prepared=Water.surveyMask(env,this.terrain)) {
    if (this.nextMask && this.nextMask.image.data===prepared.field) {
      this.mask.dispose()
      this.mask=this.uniforms.tMask.value=this.nextMask
      this.nextMask=undefined
    } else {
      ;(this.mask.image.data as Float32Array).set(prepared.field)
      this.mask.needsUpdate = true
    }
    this.waveStartRadius=prepared.radius
  }

  static surveyMask(env: EnvironmentDef, terrain: Terrain) {
    const depth = new Float32Array(MASK_N * MASK_N)
    const step = MASK_EXTENT * 2 / (MASK_N - 1)
    let nearestWaterSquared = Infinity
    for (let y = 0; y < MASK_N; y++) for (let x = 0; x < MASK_N; x++) {
      const wx = -MASK_EXTENT + x * step, wz = -MASK_EXTENT + y * step
      const height = terrain.renderedHeight(wx,wz)
      depth[y * MASK_N + x] = env.seaLevel - height
      if (depth[y * MASK_N + x] > 2) nearestWaterSquared = Math.min(nearestWaterSquared,wx*wx+wz*wz)
    }
    const radius = Number.isFinite(nearestWaterSquared)
      ? Math.max(1100,Math.sqrt(nearestWaterSquared)) : 1100
    return {field:makeShoreField(depth,MASK_N,step),radius}
  }

  setWave(cx: number, cz: number, radius: number, strength: number) {
    this.uniforms.uWave.value.set(cx,cz,radius,strength)
    this.tsunami.setVisible(radius >= 0 && strength > 0.001)
    this.waveSurface.visible = radius >= 0 && strength > 0.001
  }

  setFog(fog: THREE.FogExp2) {
    this.uniforms.uFog.value.copy(fog.color)
    this.uniforms.uFogDensity.value = fog.density
  }

  update(time: number, sunDir: THREE.Vector3, sunColor: THREE.Color, camera: THREE.Camera, wind?: THREE.Vector2) {
    this.uniforms.uTime.value = time
    this.uniforms.uRegionalTime.value=Math.max(0,this.terrain.progressValue*3-2)
    this.uniforms.uSunDir.value.copy(sunDir)
    this.uniforms.uSunColor.value.copy(sunColor)
    this.uniforms.uCam.value.copy(camera.position)
    this.uniforms.uCameraHeight.value=camera.position.y-this.mesh.position.y
    if (wind) this.uniforms.uWind.value.copy(wind).normalize()
    this.mesh.position.x = camera.position.x
    this.mesh.position.z = camera.position.z
    this.tsunami.group.position.set(-camera.position.x,0,-camera.position.z)
  }

  dispose() {
    this.nextMask?.dispose()
    this.gas.dispose()
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.mask.dispose()
    this.tsunami.dispose()
    this.waveSurface.geometry.dispose()
    ;(this.waveSurface.material as THREE.Material).dispose()
  }
}
