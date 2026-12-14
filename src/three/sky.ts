import * as THREE from 'three'
import { Sky } from 'three/addons/objects/Sky.js'
import type { EnvironmentDef } from '../sim/data'
import { clamp, smoothstep } from '../lib/noise'
import type { AssetLibrary } from './textures'
import { solarLighting, type WeatherKind } from '../sim/lighting'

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
  moon: THREE.DirectionalLight
  private moonDisc: THREE.Mesh
  sunDir = new THREE.Vector3(0, 1, 0)
  readonly horizonColor = new THREE.Color()
  readonly cloudAmbientColor = new THREE.Color(0x6d7280)
  envTexture: THREE.Texture | null = null
  private env: EnvironmentDef
  private hour = 12
  private dim = 0
  private clockTime = 0
  private hdriKey = ''
  private atmosphereTint: THREE.Color | null = null
  private weather: WeatherKind = 'clear'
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
    u.uDaylight = { value: 1 }
    u.uPanorama = { value: null }
    u.uHasPanorama = { value: 0 }
    u.uWeather = { value: 0 }
    u.uStorm = { value: 0 }
    u.uWarmth = { value: 0 }
    u.uSunDiscColor = { value: new THREE.Color() }
    u.uSunVisible = { value: 1 }
    u.uSunsetColor = { value: new THREE.Color() }
    u.showSunDisc.value = false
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
        `uniform float time;
        uniform float uSkyGain, uDaylight, uHasPanorama, uWeather, uStorm, uWarmth, uSunVisible;
        uniform vec3 uSkyTint, uHorizonColor, uSunDiscColor, uSunsetColor;
        uniform sampler2D uPanorama;`,
      )
      .replace(
        'vec3 cloudColor = skyAmbient + sunColor * shade;',
        'vec3 cloudColor = ( skyAmbient + sunColor * shade ) * 2.6;',
      )
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `
        vec3 skyCol = texColor * uSkyGain * uSkyTint;
        vec2 photoUV = vec2(atan(direction.z, direction.x) / 6.2831853 + .5, asin(clamp(direction.y, -1., 1.)) / 3.14159265 + .5);
        vec3 photo = min(texture2D(uPanorama, photoUV).rgb, vec3(4.)) * uDaylight * .35;
        skyCol = mix(skyCol, photo, uHasPanorama * .45 * (1.-uWarmth) * uDaylight * smoothstep(.01,.18,direction.y));
        vec3 night = mix(vec3(.002,.004,.009), vec3(.0005,.001,.004), max(0.,direction.y));
        vec2 starCell = floor(photoUV * vec2(1900.,950.));
        float star = fract(sin(dot(starCell,vec2(12.9898,78.233))) * 43758.5453);
        night += vec3(.15,.19,.25) * step(.9994,star) * smoothstep(.1,.5,direction.y);
        skyCol += night * (1. - uDaylight);
        vec3 overcast = mix(vec3(.24,.29,.34),vec3(.055,.075,.10),uStorm) * (.015+uDaylight*.985);
        skyCol = mix(skyCol,overcast,uWeather);
        float horizon = 1.-smoothstep(.04,.38,abs(direction.y));
        float sunSide = pow(max(0.,dot(normalize(direction.xz+vec2(.00001)),
          normalize(vSunDirection.xz+vec2(.00001)))),3.);
        vec3 haze = mix(uHorizonColor,uSunsetColor,uWarmth*sunSide*.65);
        skyCol = mix(skyCol,haze,horizon*.78);
        float sunsetBand = (direction.y-.035)/.16;
        skyCol += uSunsetColor*uWarmth*sunSide*exp(-sunsetBand*sunsetBand)*.28;
        // Composite the angular solar disc AFTER haze/photo blending, in HDR.
        // The former 100% horizon fog blend erased the sun below 7 degrees.
        float solarDisc = smoothstep(cos(.0055),cos(.0044),cosTheta);
        float aureole = pow(max(cosTheta,0.),650.);
        skyCol += uSunDiscColor*uSunVisible*(solarDisc*22.+aureole*.15);
        gl_FragColor = vec4(skyCol,1.);`,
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
    this.sun.shadow.radius = 2.5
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

    this.moon = new THREE.DirectionalLight(0x98b6e8, .04)
    this.moon.shadow.mapSize.set(1024, 1024)
    this.moon.shadow.camera.near = 200
    this.moon.shadow.camera.far = 32000
    this.moon.shadow.bias = -.0004
    this.moon.shadow.radius = 2.5
    scene.add(this.moon, this.moon.target)
    this.moonDisc = new THREE.Mesh(
      new THREE.SphereGeometry(210, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xc9d9f4, toneMapped: false, fog: false }),
    )
    scene.add(this.moonDisc)
    this.apply()
    void this.loadEnv(env)
  }

  private async loadEnv(env: EnvironmentDef) {
    const key = this.weather === 'storm' || this.weather === 'snow' ? 'overcast' : env.hdri
    if (key === this.hdriKey && this.envTexture) return
    this.hdriKey = key
    const tex = await this.assets.envMap(key)
    if (tex && this.hdriKey === key) {
      this.envTexture = tex
      this.scene.environment = tex
      this.uniforms.uPanorama.value = this.assets.skyPanorama(key)
      this.uniforms.uHasPanorama.value = this.uniforms.uPanorama.value ? 1 : 0
      this.apply()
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
    this.hour = solarLighting(hour).hour
    this.apply()
  }

  setAtmosphereTint(color: THREE.Color) {
    this.atmosphereTint = color.clone()
    this.apply()
  }

  setWeather(kind: WeatherKind) {
    const changed = this.weather !== kind
    this.weather = kind
    this.uniforms.uWeather.value = kind === 'storm' ? 1 : kind === 'snow' ? .9 : kind === 'fog' ? .5 : 0
    this.uniforms.uStorm.value = kind === 'storm' ? 1 : 0
    this.apply()
    if (changed) void this.loadEnv(this.env)
  }

  setEruptionDim(v: number) {
    const dim = clamp(v, 0, 1)
    if (dim === this.dim) return
    this.dim = dim
    this.apply()
  }

  private apply() {
    const env = this.env
    const solar = solarLighting(this.hour)
    const { daylight } = solar
    const storm = this.weather === 'storm' ? 1 : this.weather === 'snow' ? .65 : 0
    const elev = solar.elevation
    const azim = solar.azimuth

    const phi = (90 - elev) * DEG
    const theta = azim * DEG
    this.sunDir.setFromSphericalCoords(1, phi, theta)
    this.uniforms.sunPosition.value.copy(this.sunDir)

    const warm = solar.warmth
    const sunColor = new THREE.Color(0xffe9cf).lerp(new THREE.Color(0xff702e), warm * .94)
    this.sun.color.copy(sunColor)
    // Weather and eruption brightness must never reset the shadow focus.
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir,15000)
    const drySun = env.id==='rift' && this.weather==='clear'
    this.sun.intensity = daylight * (drySun ? 5.1 : 3.6) * solar.sunVisibility * (1 - this.dim * 0.62) * (1-storm*.95)
    this.scene.environmentIntensity = (.018 + daylight * .402) * (1 - this.dim * .4) * (1-storm*.55) * (1-warm*.65)
    this.moon.position.copy(this.moon.target.position).addScaledVector(this.sunDir,-15000)
    this.moon.intensity = (1 - daylight) * .12
    this.moon.castShadow = elev < -5
    this.sun.castShadow = elev > .2
    this.moonDisc.visible = daylight < .2

    this.hemi.color.set(0x718cba).lerp(new THREE.Color(0xaac4dd), daylight)
    this.hemi.color.lerp(new THREE.Color(0x929ca9), storm)
    this.hemi.color.lerp(new THREE.Color(0xe9aa9b), warm * .65)
    this.hemi.intensity = (0.03 + daylight * 0.51) * (1 - this.dim * 0.4)

    this.fill.position.copy(this.sunDir).multiplyScalar(-1)
    this.fill.position.y = Math.abs(this.fill.position.y) * 0.5 + 0.35
    this.fill.position.normalize().multiplyScalar(12000)
    this.fill.color.set(0xa8c6e8).lerp(new THREE.Color(0x939da8), storm)
    this.fill.intensity = daylight * .36 * (1 - this.dim * 0.5) * (1-storm*.5)
    if (drySun) {
      this.scene.environmentIntensity *= .53
      this.hemi.intensity *= .72
      this.fill.intensity *= .48
    }

    const turb = env.sky.turbidity + this.dim * 3.2 + (1 - daylight) * 3
    const ray = env.sky.rayleigh * (1 - this.dim * 0.2) + (1 - daylight) * 0.6
    const u = this.uniforms
    u.uWarmth.value = warm
    u.uSunDiscColor.value.copy(sunColor)
    u.uSunVisible.value = solar.sunVisibility * (1-storm*.96) * (1-this.dim*.65)
    u.uSunsetColor.value.set(0xff985e).multiplyScalar(.25+solar.twilight*.4)
    u.uDaylight.value = daylight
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
    const gain = SKY_GAIN * (0.001 + solar.twilight * .15 + daylight * .849) * (1 - this.dim * 0.16)
    u.uSkyGain.value = gain
    const ambient = .015 + daylight * .805 + solar.twilight * .18
    this.horizonColor.copy(this.atmosphereTint ?? new THREE.Color(env.fogColor))
      .lerp(new THREE.Color(0xf3a58e), warm * .6).multiplyScalar(ambient)
    ;(u.uHorizonColor.value as THREE.Color).copy(this.horizonColor)
    this.cloudAmbientColor.set(0x6d7280).lerp(new THREE.Color(0x98667f), warm * .8)

    this.renderer.toneMappingExposure =
      env.exposure * (0.8 + daylight * 0.2) * (1 - this.dim * 0.2)
  }

  update(dt: number, camera: THREE.Camera) {
    this.clockTime += dt
    this.uniforms.time.value = this.clockTime * 0.4
    this.sky.position.copy(camera.position)
    this.moonDisc.position.copy(camera.position).addScaledVector(this.sunDir, -65000)
  }

  private readonly shadowRight=new THREE.Vector3()
  private readonly shadowUp=new THREE.Vector3()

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
    // Snap in the light's image plane, not world XZ: changing altitude also
    // moves both coordinates in an oblique shadow projection.
    const texel = shadowCamera.right * 2 / this.sun.shadow.mapSize.x
    const y = wideTargetY * (1 - local) + groundY * local
    const focus=this.sun.target.position.set(camera.position.x*local,y,camera.position.z*local)
    const right=this.shadowRight.crossVectors(shadowCamera.up,this.sunDir).normalize()
    const up=this.shadowUp.crossVectors(this.sunDir,right)
    const u=focus.dot(right),v=focus.dot(up)
    focus.addScaledVector(right,Math.round(u/texel)*texel-u)
    focus.addScaledVector(up,Math.round(v/texel)*texel-v)
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 15000)
    this.sun.shadow.normalBias = 6 - 5.6 * local
    // A fixed depth bias detached nearby tree shadows by over ten metres.
    this.sun.shadow.bias = -texel*.82/(shadowCamera.far-shadowCamera.near)
    const moonCamera = this.moon.shadow.camera as THREE.OrthographicCamera
    moonCamera.left = moonCamera.bottom = -shadowCamera.right
    moonCamera.right = moonCamera.top = shadowCamera.right
    moonCamera.updateProjectionMatrix()
    this.moon.target.position.copy(this.sun.target.position)
    this.moon.position.copy(this.moon.target.position).addScaledVector(this.sunDir, -15000)
    this.moon.shadow.normalBias = this.sun.shadow.normalBias
    this.moon.shadow.bias = this.sun.shadow.bias
  }

  dispose() {
    this.sky.geometry.dispose()
    ;(this.sky.material as THREE.Material).dispose()
    this.moonDisc.geometry.dispose()
    ;(this.moonDisc.material as THREE.Material).dispose()
    this.scene.remove(this.sky, this.sun, this.sun.target, this.fill, this.fill.target, this.hemi, this.moon, this.moon.target, this.moonDisc)
    this.sun.dispose()
    this.moon.dispose()
  }
}
