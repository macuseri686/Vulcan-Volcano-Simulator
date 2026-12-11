import * as THREE from 'three'
import { mulberry32 } from '../lib/noise'
import { WEATHER, type WeatherKind } from '../sim/lighting'
import type { Terrain } from './terrain'
import { FOREST_GROUND_GLSL } from './forestGround'

const ZERO3 = new THREE.Vector3()

/** Streaming boundaries move on a grid, but overlapping particles retain
 * their absolute world coordinates. Moving the camera does not move the rain. */
export function weatherCoordinate(seed: number, anchor: number, span: number, drift = 0) {
  return ((seed * span + drift - anchor + span / 2) % span + span) % span + anchor - span / 2
}

/** World-space falling columns, from a fixed cloud altitude to live terrain.
 * Three spatial budgets resolve nearby flakes, flanks and distant slopes. */
export class WeatherSystem {
  kind: WeatherKind = 'clear'
  flash = 0
  strikeId = 0
  readonly strikePosition = new THREE.Vector3()
  private timer = 6
  private gustPulse = 0
  private drift = new THREE.Vector2()
  private random = mulberry32(8147)
  private particles: THREE.Points
  private bolt: THREE.LineSegments
  private light = new THREE.PointLight(0xc9ddff, 0, 16000, 2)
  private precipitationCount = 72000
  private uniforms = {
    ...THREE.UniformsLib.fog,
    uTime: { value: 0 }, uSnow: { value: 0 }, uDay: { value: 1 },
    uAnchor: { value: new THREE.Vector2() },
    uTop: { value: 9000 }, uBottom: { value: 0 },
    // Rain ceiling tracks the camera so precipitation never ends below it.
    uRainTop: { value: 9000 },
    // Occasional gusts push snow sideways; shake is compensated in world space.
    uGust: { value: 1 },
    uBurst: { value: 0 },
    uDrift: { value: new THREE.Vector2() },
    uShake: { value: new THREE.Vector3() },
    uLocalBottom: { value: 0 },
    tForestGround: { value: null as THREE.Texture | null },
    uWind: { value: new THREE.Vector2() },
    uScale: { value: 900 },
  }

  constructor(private scene: THREE.Scene) {
    // Snow uses three dense near-field shells as well as distant flakes.
    // The total stays fixed: switching rain to snow cannot allocate new
    // buffers or force a new shader/program during a storm.
    const positions = new Float32Array(72000 * 3)
    for (let i = 0; i < positions.length; i++) positions[i] = this.random()
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const bands = new Float32Array(72000)
    // Near and mid shells carry most of the budget: the view frustum only
    // samples a thin slice of each column, so density has to live close in.
    const bounds = [0, 26000, 44000, 58000, 66000, 72000]
    for (let band = 1; band < bounds.length; band++) bands.fill(band / 4, bounds[band - 1], bounds[band])
    geometry.setAttribute('aBand', new THREE.BufferAttribute(bands, 1))
    this.particles = new THREE.Points(geometry, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: true,
      blending: THREE.NormalBlending,
      vertexShader: `
        #include <fog_pars_vertex>
        ${FOREST_GROUND_GLSL}
        uniform float uTime, uSnow, uScale;
        uniform vec2 uAnchor, uWind;
        uniform float uTop, uBottom, uRainTop, uGust, uBurst, uLocalBottom;
        uniform vec2 uDrift;
        uniform vec3 uShake;
        attribute float aBand;
        varying float vAlpha;
        varying vec2 vDirection;
        varying float vAspect;
        void main() {
          float speed = mix(420., 260., uSnow);
          // Band values are 0.25..1.25; inclusive comparisons keep each band
          // on its intended shell (a strict < silently dropped the near shell).
          float span = aBand <= .25 ? 512. : aBand <= .5 ? 2048. : aBand <= .75 ? 7000. : 28000.;
          float local = 1.-step(.25,aBand);
          // Rain falls from the storm base up past the camera, never ending
          // below it; snow keeps the full atmospheric column.
          float tall = max(1600., uTop-uBottom);
          float height = mix(max(600., uRainTop-uBottom), tall, uSnow);
          float bottom = mix(uBottom,uLocalBottom,local);
          // Gusts shove snow sideways in pulses; rain keeps a steady drift.
          // The drift is accumulated on the CPU so gust speed changes never
          // teleport the field (uWind * uTime * gust would).
          vec2 drift = uDrift;
          vec3 p = vec3(
            mod(position.x * span + drift.x-uAnchor.x + span*.5,span)+uAnchor.x-span*.5,
            mod(position.y * height - uTime * speed-bottom,height)+bottom,
            mod(position.z * span + drift.y-uAnchor.y + span*.5,span)+uAnchor.y-span*.5
          );
          p.x += sin(uTime * .8 + position.z * 80.) * 3. * uSnow * mix(.4, 1.6, clamp(uGust, 0., 1.));
          // A gust tears the field apart per flake: dispersion makes the burst
          // visible even though the field stays statistically homogeneous.
          p.x += uSnow * uBurst * (position.z - .5) * 200.;
          // Camera shake must not ride the precipitation: move the field WITH
          // the camera so it stays view-stable while the view shakes.
          p += uShake;
          float ground = forestGroundAt(p.xz).x;
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.);
          gl_Position = projectionMatrix * mvPosition;
          float size = mix(mix(3., 16., aBand), mix(2., 10., aBand), uSnow) * (.65+position.z*.7);
          float pixels = size * uScale / max(1., -mvPosition.z);
          gl_PointSize = clamp(pixels * mix(.6,1.,uSnow),1.,40.);
          // Subpixel flakes lose coverage instead of becoming a flat layer of
          // identical minimum-size dots. The terrain/depth buffer hides them.
          vAlpha = min(1.,pixels*pixels) * smoothstep(1.,12.,-mvPosition.z) * step(ground+.6,p.y) * step(p.y,uTop);
          vec2 velocity = (viewMatrix * vec4(uWind.x,-speed,uWind.y,0.)).xy;
          vDirection = normalize(velocity+vec2(.00001));
          vAspect = mix(.07,1.,uSnow);
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        #include <fog_pars_fragment>
        uniform float uSnow, uDay, uBurst;
        varying float vAlpha;
        varying vec2 vDirection;
        varying float vAspect;
        void main() {
          // gl_PointCoord.y runs downward; flip it so q matches the
          // y-up screen direction used by vDirection.
          vec2 q = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) - .5;
          // During a burst, flakes stretch into streaks along the fall/gust
          // direction. The stretch stays inside the sprite so no edge clipping
          // (square dashes) can occur.
          vec2 sd = vec2(dot(q, vec2(-vDirection.y, vDirection.x)), dot(q, vDirection));
          float snow = 1. - smoothstep(.12, .5, length(sd * vec2(mix(1., 2.2, uSnow * uBurst), 1.)));
          vec2 streak = vec2(dot(q,vec2(-vDirection.y,vDirection.x)),dot(q,vDirection));
          float rain = (1. - smoothstep(vAspect*.15,vAspect,abs(streak.x))) * (1. - smoothstep(.2,.5,abs(streak.y)));
          // Snow is diffuse reflectance; a minimum alpha still leaves enough
          // nearby flakes for parallax and occlusion at the horizon.
          float a = mix(rain * .5, snow * mix(.62,1.,vAlpha), uSnow) * mix(1.,vAlpha,uSnow) * vAlpha * step(.001,vAlpha);
          if (a < .003) discard;
          gl_FragColor = vec4(vec3(.65, .75, .88) * (.025 + uDay * .975), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    }))
    geometry.setDrawRange(0, this.precipitationCount)
    this.particles.frustumCulled = false
    this.particles.visible = false
    this.bolt = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
      color: new THREE.Color(5, 6, 9), transparent: true, toneMapped: false,
    }))
    this.bolt.visible = false
    scene.add(this.particles, this.bolt, this.light)
  }

  setWeather(kind: WeatherKind) {
    if (this.kind !== kind) { this.timer = 4; this.flash = 0 }
    this.kind = kind
    this.particles.visible = WEATHER[kind].precipitation > 0
    // Thunderstorms want visibly heavier curtains than the snow shell budget:
    // draw the near, mid and inner-far bands, not just the nearest shell.
    this.precipitationCount = kind === 'snow' ? 72000 : kind === 'storm' ? 44000 : 0
    this.particles.geometry.setDrawRange(0, this.precipitationCount)
    this.uniforms.uSnow.value = kind === 'snow' ? 1 : 0
    if (kind !== 'storm') { this.bolt.visible = false; this.light.intensity = 0 }
  }

  update(dt: number, time: number, camera: THREE.Camera, terrain: Terrain, day: number, wind: THREE.Vector2, scale: number, shake?: THREE.Vector3) {
    this.uniforms.uTime.value = time
    // Slow gust envelope plus occasional bursts drive snow sideways.
    this.gustPulse *= Math.exp(-dt * 0.3)
    if (this.random() < dt * 0.18) this.gustPulse = 1
    const env = 0.55 + 0.35 * Math.sin(time * 0.23) + 0.25 * Math.sin(time * 0.61 + 1.7)
    const gust = Math.max(0.2, Math.min(2.2, env + this.gustPulse))
    this.uniforms.uGust.value = gust
    this.uniforms.uBurst.value = this.gustPulse
    // Snow drifts gently between bursts and gets shoved sideways by them.
    // Accumulating on the CPU keeps gust pulses from teleporting the field.
    const snowWind = 6 + 14 * env + 420 * this.gustPulse
    const windScale = this.kind === 'snow' ? snowWind : 20
    this.drift.addScaledVector(wind, dt * windScale)
    this.uniforms.uDrift.value.copy(this.drift)
    this.uniforms.uShake.value.copy(shake ?? ZERO3)
    this.uniforms.uAnchor.value.set(Math.floor(camera.position.x / 256) * 256, Math.floor(camera.position.z / 256) * 256)
    const platform = terrain.terrainEnv?.()?.platform ?? 0
    this.uniforms.uTop.value = platform + 8800
    this.uniforms.uRainTop.value = Math.max(platform + 3400, camera.position.y + 800)
    this.uniforms.uLocalBottom.value = Math.floor(camera.position.y / 256) * 256 - 768
    this.uniforms.uBottom.value = platform - 1200
    this.uniforms.tForestGround.value = terrain.forestSurfaceTexture
    // Streak orientation follows the wind; during a snow burst the flakes
    // flatten into near-horizontal streaks.
    // Streak orientation must match the actual drift rate, or the ellipses
    // point perpendicular to the motion.
    this.uniforms.uWind.value.copy(wind).multiplyScalar(this.kind === 'snow' ? windScale : 20)
    this.uniforms.uDay.value = day
    this.uniforms.uScale.value = scale
    this.flash *= Math.exp(-dt * 13)
    if (this.kind === 'storm') {
      this.timer -= dt
      if (this.timer <= 0) {
        this.timer = 5 + this.random() * 11
        this.strike(camera.position, terrain)
        this.flash = 1
      }
    }
    this.bolt.visible = this.kind === 'storm' && this.flash > .015
    ;(this.bolt.material as THREE.LineBasicMaterial).opacity = this.flash
    this.light.intensity = this.kind === 'storm' ? this.flash * 8e7 : 0
  }

  private strike(camera: THREE.Vector3, terrain: Terrain) {
    const angle = this.random() * Math.PI * 2
    const x = camera.x + Math.cos(angle) * 3500, z = camera.z + Math.sin(angle) * 3500
    const y = terrain.renderedHeight(x, z)
    this.strikePosition.set(x, y, z)
    this.strikeId++
    const points: number[] = []
    let prev = new THREE.Vector3(x, y + 4500, z)
    for (let i = 1; i <= 28; i++) {
      const next = new THREE.Vector3(x + (this.random() - .5) * 240, y + 4500 * (1 - i / 28), z + (this.random() - .5) * 240)
      points.push(...prev.toArray(), ...next.toArray())
      if (i % 5 === 0) points.push(...next.toArray(), next.x + 350, next.y - 400, next.z - 200)
      prev = next
    }
    this.bolt.geometry.dispose()
    this.bolt.geometry = new THREE.BufferGeometry()
    this.bolt.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    this.light.position.set(x, y + 1500, z)
  }

  dispose() {
    this.scene.remove(this.particles, this.bolt, this.light)
    this.particles.geometry.dispose()
    ;(this.particles.material as THREE.Material).dispose()
    this.bolt.geometry.dispose()
    ;(this.bolt.material as THREE.Material).dispose()
    this.light.dispose()
  }
}
