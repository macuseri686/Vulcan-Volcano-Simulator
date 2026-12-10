import * as THREE from 'three'
import { Sky } from 'three/addons/objects/Sky.js'
import type { EnvironmentDef } from '../sim/data'
import { clamp, smoothstep } from '../lib/noise'
import type { AssetLibrary } from './textures'

const DEG = Math.PI / 180

/**
 * The Preetham sky model emits radiance far above 1.0, so it has to be brought
 * into the same range as the rest of the scene before the tone mapper sees it.
 * Too high and every pixel clips to white; too low and dusk goes black.
 */
const SKY_GAIN = 0.062

export class SkyRig {
  sky: Sky
  sun: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  fill: THREE.DirectionalLight
  sunDir = new THREE.Vector3(0, 1, 0)
  envTexture: THREE.Texture | null = null
  private env: EnvironmentDef
  private hour = 12
  private dim = 0
  private clockTime = 0
  private hdriKey = ''
  private uniforms: Record<string, THREE.IUniform>

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private assets: AssetLibrary,
    env: EnvironmentDef,
  ) {
    this.env = env

    this.sky = new Sky()
    this.sky.scale.setScalar(90000)
    this.sky.renderOrder = -10
    scene.add(this.sky)

    const u = this.sky.material.uniforms
    this.uniforms = u

    // Bring the physical sky radiance down into scene range and art-direct the
    // hue: clear airs read cool and blue, dusty or sunset airs read warm.
    u.uSkyGain = { value: SKY_GAIN }
    u.uSkyTint = { value: new THREE.Color(1, 1, 1) }
    // A broad, pale haze band at the true horizon. Without it the distant
    // ranges are fogged toward a colour the sky never reaches, so they read
    // as a bright cut-out silhouette instead of dissolving into the air.
    u.uHorizonColor = { value: new THREE.Color(env.fogColor) }
    u.uHorizonStrength = { value: 1 }
    // Cloud UVs are scaled by 1000 inside the shader; anything below ~0.0003
    // collapses the whole sky onto one near-constant noise sample (i.e. no
    // clouds at all). 0.0005 gives a few cirrus banks across the dome.
    u.cloudScale.value = 0.00055
    u.cloudSpeed.value = 0.00001
    u.cloudCoverage.value = 0.55
    u.cloudDensity.value = 0.5
    u.cloudElevation.value = 0.68
    u.time.value = 0

    const mat = this.sky.material as THREE.ShaderMaterial
    mat.fragmentShader = mat.fragmentShader
      .replace(
        'uniform float time;',
        'uniform float time;\n\t\tuniform float uSkyGain;\n\t\tuniform vec3 uSkyTint;\n\t\tuniform vec3 uHorizonColor;\n\t\tuniform float uHorizonStrength;',
      )
      .replace(
        'vec3 cloudColor = skyAmbient + sunColor * shade;',
        'vec3 cloudColor = ( skyAmbient + sunColor * shade ) * 2.6;',
      )
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `
        vec3 skyCol = texColor * uSkyGain * uSkyTint;
        // Flatten the sky into a wide, slightly warm haze band near the
        // horizon. Aerial perspective then blends the far ranges into the
        // same value instead of leaving a bright rim against darker blue.
        float horizon = 1.0 - smoothstep( 0.12, 0.48, direction.y );
        vec3 haze = uHorizonColor;
        gl_FragColor = vec4( skyCol, 1.0 );`,
      )
      .replace(
        '#include <tonemapping_fragment>',
        `#include <tonemapping_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, horizon * uHorizonStrength);`,
      )
    mat.needsUpdate = true

    u.turbidity.value = env.sky.turbidity
    u.rayleigh.value = env.sky.rayleigh
    u.mieCoefficient.value = env.sky.mie
    u.mieDirectionalG.value = env.sky.mieG

    this.sun = new THREE.DirectionalLight(0xfff0dd, 3)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    const cam = this.sun.shadow.camera as THREE.OrthographicCamera
    cam.left = -8200
    cam.right = 8200
    cam.top = 8200
    cam.bottom = -8200
    cam.near = 200
    cam.far = 32000
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 6
    scene.add(this.sun)
    scene.add(this.sun.target)

    this.hemi = new THREE.HemisphereLight(0xaac4dd, new THREE.Color(env.ground), 0.3)
    scene.add(this.hemi)

    // Cool bounce fill from the anti-solar side. Physically it stands in for
    // multiple scattering in the air; visually it keeps shadowed slopes blue
    // instead of muddy brown.
    this.fill = new THREE.DirectionalLight(0xa8c6e8, 0)
    scene.add(this.fill)
    scene.add(this.fill.target)

    this.apply()
    void this.loadEnv(env)
  }

  private async loadEnv(env: EnvironmentDef) {
    const key = env.hdri
    if (key === this.hdriKey && this.envTexture) return
    this.hdriKey = key
    const tex = await this.assets.envMap(key)
    if (tex) {
      this.envTexture = tex
      this.scene.environment = tex
      this.scene.environmentIntensity = 0.42
    }
  }

  setEnvironment(env: EnvironmentDef, scene: THREE.Scene) {
    this.env = env
    const u = this.uniforms
    u.turbidity.value = env.sky.turbidity
    u.rayleigh.value = env.sky.rayleigh
    u.mieCoefficient.value = env.sky.mie
    u.mieDirectionalG.value = env.sky.mieG
    ;(u.uHorizonColor.value as THREE.Color).set(env.fogColor)
    this.hemi.groundColor.set(env.ground)
    this.hour = env.hour
    this.apply()
    void this.loadEnv(env)
    scene.environment = this.envTexture
  }

  setHour(hour: number) {
    this.hour = clamp(hour, 5.4, 20.2)
    this.apply()
  }

  setEruptionDim(v: number) {
    this.dim = clamp(v, 0, 1)
    this.apply()
  }

  private apply() {
    const env = this.env
    const daylight = smoothstep(5.6, 8.2, this.hour) * (1 - smoothstep(18.2, 20.4, this.hour))
    // Keep the sun low enough to rake the cone: a high noon sun flattens every
    // ridge into mush. 8-36 degrees gives long shadows and readable relief.
    const elev = clamp(8 + 28 * Math.sin(clamp((this.hour - 6) / 12, 0, 1) * Math.PI), 2, 48)
    const azim = 55 + (this.hour - 6) * 10

    const phi = (90 - elev) * DEG
    const theta = azim * DEG
    this.sunDir.setFromSphericalCoords(1, phi, theta)
    this.uniforms.sunPosition.value.copy(this.sunDir)

    const warm = smoothstep(18, 2, elev)
    const sunColor = new THREE.Color(0xffe9cf).lerp(new THREE.Color(0xffa35c), warm * 0.9)
    this.sun.color.copy(sunColor)
    this.sun.position.copy(this.sunDir).multiplyScalar(15000)
    this.sun.target.position.set(0, 0, 0)
    this.sun.intensity = (0.5 + daylight * 3.1) * (1 - this.dim * 0.62)

    this.hemi.intensity = (0.2 + daylight * 0.34) * (1 - this.dim * 0.4)

    this.fill.position.copy(this.sunDir).multiplyScalar(-1)
    this.fill.position.y = Math.abs(this.fill.position.y) * 0.5 + 0.35
    this.fill.position.normalize().multiplyScalar(12000)
    this.fill.intensity = (0.06 + daylight * 0.3) * (1 - this.dim * 0.5)

    const turb = env.sky.turbidity + this.dim * 3.2 + (1 - daylight) * 3
    const ray = env.sky.rayleigh * (1 - this.dim * 0.2) + (1 - daylight) * 0.6
    const u = this.uniforms
    u.turbidity.value = turb
    u.rayleigh.value = ray

    // Cloud cover opens up in fair weather and thickens a little in an
    // eruption, but never so much that the whole sky goes muddy green.
    const overcast = env.hdri === 'overcast' ? 1 : env.hdri === 'sunset' ? 0.75 : 0.55
    // An eruption column punches through fair-weather cloud; thin the deck as
    // the plume takes over so the ash column reads against clear sky.
    // The built-in procedural deck is superseded by the mip-mapped dome
    // in clouds.ts; leave this off to avoid two competing cloud layers.
    u.cloudCoverage.value = 0
    u.cloudDensity.value = 0.5

    // Clear skies stay cool blue; dusty and sunset skies drift warm.
    const dusty = clamp((turb - 2.4) / 5.5, 0, 1)
    const tint = u.uSkyTint.value as THREE.Color
    tint.setRGB(
      0.86 + dusty * 0.28 + this.dim * 0.06,
      0.97 + dusty * 0.01 - this.dim * 0.02,
      1.24 - dusty * 0.42 - this.dim * 0.1,
    )
    const gain = SKY_GAIN * (0.75 + daylight * 0.25) * (1 - this.dim * 0.16)
    u.uSkyGain.value = gain

    this.renderer.toneMappingExposure =
      env.exposure * (0.58 + daylight * 0.42) * (1 - this.dim * 0.2)
  }

  update(dt: number, camera: THREE.Camera) {
    this.clockTime += dt
    this.uniforms.time.value = this.clockTime * 0.4
    this.sky.position.set(camera.position.x, 0, camera.position.z)
  }

  /** Keep high-resolution sun shadows around a low-flying camera. */
  setShadowFocus(camera: THREE.Camera, groundY: number, wideTargetY: number) {
    const altitude = Math.max(0, camera.position.y - groundY)
    const local = 1 - smoothstep(500, 1800, altitude)
    const extent = 8200 - local * 7200
    const shadowCamera = this.sun.shadow.camera as THREE.OrthographicCamera
    if (Math.abs(shadowCamera.right - extent) > 16) {
      shadowCamera.left = shadowCamera.bottom = -extent
      shadowCamera.right = shadowCamera.top = extent
      shadowCamera.updateProjectionMatrix()
    }
    // Snap the focus to shadow texels to reduce crawling during camera motion.
    const texel = extent * 2 / this.sun.shadow.mapSize.x
    const x = Math.round(camera.position.x * local / texel) * texel
    const z = Math.round(camera.position.z * local / texel) * texel
    const y = wideTargetY * (1 - local) + groundY * local
    this.sun.target.position.set(x, y, z)
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 15000)
    this.sun.shadow.normalBias = 6 - 5.6 * local
  }

  dispose() {
    this.sky.geometry.dispose()
    ;(this.sky.material as THREE.Material).dispose()
  }
}
