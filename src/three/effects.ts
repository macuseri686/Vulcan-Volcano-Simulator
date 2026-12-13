import * as THREE from 'three'
import { ventActivity } from '../sim/lavaPulse'
import type { AssetLibrary } from './textures'
import type { Terrain } from './terrain'
import { clamp, mulberry32, smoothstep } from '../lib/noise'
import { rockGeometry } from './rockGeometry'
import { moltenMaterial } from './molten'
import { lavaRadiance } from '../sim/lighting'

/* ------------------------------------------------------------------ */
/* Falling ash                                                         */
/* ------------------------------------------------------------------ */

export class AshFall {
  points: THREE.Points
  private u: Record<string, THREE.IUniform>
  private mat: THREE.ShaderMaterial

  constructor(assets: AssetLibrary, count = 8000) {
    const seeds = new Float32Array(count * 4)
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random()
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4000, 0), 30000)

    this.u = {
      ...THREE.UniformsLib.fog,
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uHeight: { value: 6200 },
      uRadius: { value: 9000 },
      uWind: { value: new THREE.Vector2(1, 0.2) },
      uCenter: { value: new THREE.Vector3(0, 300, 0) },
    }

    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        uniform float uTime;
        uniform float uIntensity;
        uniform float uHeight;
        uniform float uRadius;
        uniform vec2 uWind;
        uniform vec3 uCenter;
        attribute vec4 aSeed;
        varying float vAlpha;
        void main() {
          float fall = fract(aSeed.x + uTime * (0.011 + aSeed.y * 0.018));
          vec3 p;
          p.x = uCenter.x + (aSeed.z * 2.0 - 1.0) * uRadius + uWind.x * fall * 2600.0;
          p.z = uCenter.z + (aSeed.w * 2.0 - 1.0) * uRadius + uWind.y * fall * 2600.0;
          p.y = uCenter.y + (1.0 - fall) * uHeight;
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((1.0 + aSeed.y * 3.2) * 700.0 / max(-mvPosition.z, 1.0), 1.0, 7.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          vAlpha = uIntensity * (0.12 + aSeed.z * 0.32) * smoothstep(0.0, 0.12, uIntensity);
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float a = (1.0 - d * 2.0) * vAlpha;
          gl_FragColor = vec4(0.34, 0.32, 0.30, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    })

    this.points = new THREE.Points(geo, this.mat)
    this.points.frustumCulled = false
    this.points.renderOrder = 4
  }

  update(time: number, intensity: number, windDir: THREE.Vector2, windSpeed: number, centerY: number) {
    this.u.uTime.value = time
    this.u.uIntensity.value = intensity
    this.u.uWind.value.copy(windDir)
    this.u.uCenter.value.set(0, centerY - 800, 0)
    this.u.uRadius.value = 7000 + windSpeed * 60
  }

  dispose() {
    this.points.geometry.dispose()
    this.mat.dispose()
  }
}

/* ------------------------------------------------------------------ */
/* Pyroclastic density current                                         */
/* ------------------------------------------------------------------ */

interface PyroParticle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  life: number
  delay: number
  size: number
  seed: number
}

export class Pyroclastic {
  points: THREE.Points
  private mat: THREE.ShaderMaterial
  private u: Record<string, THREE.IUniform>
  private parts: PyroParticle[] = []
  private positions: Float32Array
  private colors: Float32Array
  private sizes: Float32Array
  private alphas: Float32Array
  private count: number
  active = false
  private t = 0
  private sources: THREE.Vector3[] = []
  private runoutScale = 1

  constructor(assets: AssetLibrary, private terrain: Terrain, count = 2400) {
    this.count = count
    this.positions = new Float32Array(count * 3)
    this.colors = new Float32Array(count * 3)
    this.sizes = new Float32Array(count)
    this.alphas = new Float32Array(count)

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1))
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30000)

    this.u = {
      ...THREE.UniformsLib.fog,
      tPuff: { value: assets.puff },
      uScale: { value: 1200 },
    }

    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(-mvPosition.z, 1.0), 1.0, 420.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          vColor = aColor;
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D tPuff;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 t = texture2D(tPuff, gl_PointCoord);
          float a = t.a * vAlpha;
          if (a < 0.004) discard;
          // Dense ash is lit matter, not an emissive beige sprite. Preserve
          // the puff's internal billows and keep only a faint hot birth tint.
          vec3 ash = vColor * (0.42 + t.r * 0.85);
          gl_FragColor = vec4(ash, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    })
    this.mat.toneMapped = true

    this.points = new THREE.Points(geo, this.mat)
    this.points.frustumCulled = false
    this.points.renderOrder = 2
    this.points.visible = false
  }

  start(ventY: number, intensity: number, sources: readonly THREE.Vector3[] = [], runoutScale = 1) {
    this.sources = sources.map(p=>p.clone())
    this.runoutScale=runoutScale
    const rnd = mulberry32(4242 + Math.floor(intensity * 1000))
    this.parts = []
    for (let i = 0; i < this.count; i++) {
      const source = sources[i%Math.max(1,sources.length)]
      const ang = source ? Math.atan2(source.z,source.x)+(rnd()-.5)*.8 : rnd()*Math.PI*2
      const speed = (35 + rnd() * 105 * (0.6 + intensity))*runoutScale
      this.parts.push({
        x: (source?.x ?? 0)+(rnd() - 0.5) * 120,
        y: (source?.y ?? ventY) + 40 + rnd() * 120,
        z: (source?.z ?? 0)+(rnd() - 0.5) * 120,
        vx: Math.cos(ang) * speed,
        vy: 8 + rnd() * 26,
        vz: Math.sin(ang) * speed,
        age: 0,
        life: (5 + rnd() * 9)*(sources.length ? 1.5 : 1),
        delay: rnd() * 9,
        size: (55 + rnd() * 190)*(sources.length ? 1.4 : 1),
        seed: rnd(),
      })
    }
    this.active = true
    this.t = 0
    this.points.visible = true
  }

  update(dt: number, terrain: Terrain, intensity: number) {
    if (!this.active) return
    this.t += dt
    const parts = this.parts
    const pos = this.positions
    const col = this.colors
    const siz = this.sizes
    const alp = this.alphas

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      p.age += dt
      if (p.age < p.delay) {
        pos[i * 3] = p.x
        pos[i * 3 + 1] = p.y
        pos[i * 3 + 2] = p.z
        alp[i] = 0
        continue
      }
      const life = p.age - p.delay
      if (life > p.life) {
        alp[i] = 0
        if (this.sources.length) {
          // Sustained column-collapse currents, not one short puff at each
          // rim sector. Fade out each parcel before quietly respawning it.
          const source=this.sources[i%this.sources.length]
          const a=Math.atan2(source.z,source.x)+(p.seed-.5)*.8
          const speed=(80+p.seed*130)*this.runoutScale
          p.x=source.x;p.y=source.y+30;p.z=source.z
          p.vx=Math.cos(a)*speed;p.vz=Math.sin(a)*speed;p.vy=6
          p.age=0;p.delay=p.seed*1.5
        }
        continue
      }

      const e = 60
      const gx = (terrain.sampleGround(p.x + e, p.z) - terrain.sampleGround(p.x - e, p.z)) / (2 * e)
      const gz = (terrain.sampleGround(p.x, p.z + e) - terrain.sampleGround(p.x, p.z - e)) / (2 * e)
      p.vx += -gx * 42 * dt
      p.vz += -gz * 42 * dt
      p.vy -= 11 * dt
      const drag = 1 - (this.sources.length ? .10 : .5) * dt
      p.vx *= drag
      p.vz *= drag

      p.x += p.vx * dt
      p.z += p.vz * dt
      p.y += p.vy * dt

      const ground = terrain.sampleGround(p.x, p.z)
      if (p.y < ground + 12) {
        p.y = ground + 12
        p.vy = 0
        p.vx *= 0.985
        p.vz *= 0.985
      }

      const lifeN = life / p.life
      const hot = this.sources.length ? 0 : 1 - smooth(lifeN, 0.0, 0.22)
      col[i * 3] = (this.sources.length ? .15 : .095) + hot * 0.30
      col[i * 3 + 1] = (this.sources.length ? .14 : .085) + hot * 0.07
      col[i * 3 + 2] = (this.sources.length ? .13 : .080) + hot * 0.012
      siz[i] = p.size * (0.8 + lifeN * 1.5)
      alp[i] = smooth(lifeN, 0, 0.06) * (1 - smooth(lifeN, 0.55, 1)) * 0.22 * intensity
      pos[i * 3] = p.x
      pos[i * 3 + 1] = p.y
      pos[i * 3 + 2] = p.z
    }

    this.points.geometry.attributes.position.needsUpdate = true
    this.points.geometry.attributes.aColor.needsUpdate = true
    this.points.geometry.attributes.aSize.needsUpdate = true
    this.points.geometry.attributes.aAlpha.needsUpdate = true
  }

  stop() {
    this.active = false
    this.points.visible = false
  }

  dispose() {
    this.points.geometry.dispose()
    this.mat.dispose()
  }
}

function smooth(v: number, a: number, b: number) {
  const t = clamp((v - a) / (b - a || 1e-5), 0, 1)
  return t * t * (3 - 2 * t)
}

/* ------------------------------------------------------------------ */
/* Lava fountains / ballistic bombs                                    */
/* ------------------------------------------------------------------ */

interface Bomb {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  life: number
  size: number
  alive: boolean
}

export class Fountains {
  points: THREE.Points
  private mat: THREE.ShaderMaterial
  private u: Record<string, THREE.IUniform>
  private bombs: Bomb[] = []
  private positions: Float32Array
  private colors: Float32Array
  private sizes: Float32Array
  private alphas: Float32Array
  private accumulator = 0
  active = false
  private vent = new THREE.Vector3()
  private rate = 0
  private intensity = 0
  private rnd = mulberry32(777)

  constructor(assets: AssetLibrary, count = 1500) {
    this.positions = new Float32Array(count * 3)
    this.colors = new Float32Array(count * 3)
    this.sizes = new Float32Array(count)
    this.alphas = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      this.bombs.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        age: 0, life: 1, size: 20, alive: false,
      })
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1))
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2000, 0), 20000)

    this.u = { ...THREE.UniformsLib.fog, tPuff: { value: assets.puff }, uScale: { value: 1200 } }
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(-mvPosition.z, 1.0), 1.0, 220.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          vColor = aColor;
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D tPuff;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r2=dot(q,q);
          float core=1.-smoothstep(.015,.28,r2);
          float a = (exp(-r2 * 5.0)*.5+core*.8) * vAlpha;
          if (a < 0.004) discard;
          vec3 emission=vColor*(1.+core*2.);
          #ifdef USE_FOG
            #ifdef FOG_EXP2
            emission*=exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
            #else
            emission*=1.-smoothstep(fogNear,fogFar,vFogDepth);
            #endif
          #endif
          gl_FragColor = vec4(emission, a);
        }
      `,
    })
    this.mat.toneMapped = false

    this.points = new THREE.Points(geo, this.mat)
    this.points.frustumCulled = false
    this.points.visible = false
    this.points.renderOrder = 2
  }

  start(vent: THREE.Vector3, intensity: number) {
    for (const bomb of this.bombs) bomb.alive = false
    this.alphas.fill(0)
    this.points.geometry.attributes.aAlpha.needsUpdate = true
    this.accumulator = 0
    this.vent.copy(vent)
    this.intensity = intensity
    this.rate = 60 + intensity * 460
    this.active = true
    this.points.visible = true
  }

  update(dt: number, time: number) {
    if (!this.active) return
    this.accumulator += this.rate * dt
    const spawn = Math.min(120, Math.floor(this.accumulator))
    this.accumulator -= spawn
    const rnd = this.rnd

    let spawned = 0
    for (let i = 0; i < this.bombs.length && spawned < spawn; i++) {
      const b = this.bombs[i]
      if (b.alive) continue
      b.alive = true
      const a = rnd() * Math.PI * 2
      const r = rnd() * 70
      const power = 60 + rnd() * 210 * (0.5 + this.intensity)
      b.x = this.vent.x + Math.cos(a) * r
      b.y = this.vent.y + 12
      b.z = this.vent.z + Math.sin(a) * r
      b.vx = Math.cos(a) * power * (0.22 + rnd() * 0.35)
      b.vz = Math.sin(a) * power * (0.22 + rnd() * 0.35)
      b.vy = power * (1.0 + rnd() * 0.75)
      b.age = 0
      b.life = 2.5 + rnd() * 3.4
      b.size = 1 + rnd() * 4
      spawned++
    }

    const n = this.bombs.length
    for (let i = 0; i < n; i++) {
      const b = this.bombs[i]
      if (!b.alive) {
        this.alphas[i] = 0
        continue
      }
      b.age += dt
      if (b.age > b.life) {
        b.alive = false
        this.alphas[i] = 0
        continue
      }
      b.vy -= 26 * dt
      b.x += b.vx * dt
      b.y += b.vy * dt
      b.z += b.vz * dt
      const lifeN = b.age / b.life
      this.positions[i * 3] = b.x
      this.positions[i * 3 + 1] = b.y
      this.positions[i * 3 + 2] = b.z
      const heat = 1 - smoothstep(.3, 1, lifeN)
      this.colors[i * 3] = heat * (2 + heat * 6)
      this.colors[i * 3 + 1] = heat * (.04 + heat * 2.8)
      this.colors[i * 3 + 2] = heat * (.002 + heat * heat * .45)
      this.sizes[i] = b.size * (1 - lifeN * 0.3)
      this.alphas[i] = (1 - lifeN) * 0.9
    }

    this.points.geometry.attributes.position.needsUpdate = true
    this.points.geometry.attributes.aColor.needsUpdate = true
    this.points.geometry.attributes.aSize.needsUpdate = true
    this.points.geometry.attributes.aAlpha.needsUpdate = true
  }

  stop() {
    this.active = false
    this.points.visible = false
  }

  dispose() {
    this.points.geometry.dispose()
    this.mat.dispose()
  }
}

/* ------------------------------------------------------------------ */
/* Lightning                                                           */
/* ------------------------------------------------------------------ */

export class Lightning {
  group = new THREE.Group()
  private bolts: THREE.Line[] = []
  private timer = 0
  private flash = 0
  private rnd = mulberry32(9911)
  private active = false
  private plumeHeight = 8000
  private material: THREE.LineBasicMaterial
  flashValue = 0

  constructor(scene: THREE.Scene) {
    this.material = new THREE.LineBasicMaterial({
      color: 0xd8ecff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    for (let i = 0; i < 5; i++) {
      const g = new THREE.BufferGeometry()
      const line = new THREE.Line(g, this.material)
      line.visible = false
      line.frustumCulled = false
      this.bolts.push(line)
      this.group.add(line)
    }
    this.group.renderOrder = 7
    scene.add(this.group)
  }

  start(ventY: number, plumeHeight: number) {
    this.active = true
    this.plumeHeight = plumeHeight
    this.timer = 1.5
    this.ventY = ventY
  }

  private ventY = 2000

  update(dt: number) {
    this.flash = Math.max(0, this.flash - dt * 5.5)
    this.flashValue = this.flash
    this.material.opacity = this.flash

    if (!this.active) return
    this.timer -= dt
    if (this.timer <= 0) {
      this.timer = 1.6 + this.rnd() * 4.5
      this.strike()
    }
    for (const b of this.bolts) {
      if (b.visible) {
        b.visible = this.flash > 0.02
      }
    }
  }

  private strike() {
    const bolt = this.bolts[Math.floor(this.rnd() * this.bolts.length)]
    const h = this.plumeHeight * (0.45 + this.rnd() * 0.5)
    const baseY = this.ventY + h * 0.6
    const spread = this.plumeHeight * 0.35
    const ox = (this.rnd() - 0.5) * spread
    const oz = (this.rnd() - 0.5) * spread
    const pts: THREE.Vector3[] = []
    const segments = 14
    let x = ox
    let z = oz
    for (let i = 0; i <= segments; i++) {
      const t = i / segments
      const jitter = (1 - Math.abs(t - 0.5) * 1.6) * this.plumeHeight * 0.055
      x = ox + Math.sin(i * 2.1 + this.rnd() * 3) * jitter
      z = oz + Math.cos(i * 1.7 + this.rnd() * 3) * jitter
      pts.push(new THREE.Vector3(x, baseY + t * h * 0.5, z))
    }
    bolt.geometry.dispose()
    bolt.geometry = new THREE.BufferGeometry().setFromPoints(pts)
    bolt.visible = true
    this.flash = 1
  }

  stop() {
    this.active = false
    this.flash = 0
    this.flashValue = 0
    this.material.opacity = 0
    for (const b of this.bolts) b.visible = false
  }

  dispose() {
    for (const b of this.bolts) b.geometry.dispose()
    this.material.dispose()
  }
}

/* ------------------------------------------------------------------ */
/* Opening blast shockwave                                             */
/* ------------------------------------------------------------------ */

export class Shockwave {
  mesh: THREE.Mesh
  private mat: THREE.MeshBasicMaterial
  private t = -1
  private origin = new THREE.Vector3()

  constructor(scene: THREE.Scene) {
    const geo = new THREE.RingGeometry(1, 1.055, 96)
    geo.rotateX(-Math.PI / 2)
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffe6c4,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    this.mesh = new THREE.Mesh(geo, this.mat)
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 6
    scene.add(this.mesh)
  }

  trigger(pos: THREE.Vector3) {
    this.origin.copy(pos)
    this.mesh.position.set(pos.x, pos.y + 60, pos.z)
    this.mesh.visible = true
    this.t = 0
  }

  update(dt: number) {
    if (this.t < 0) return
    this.t += dt
    const d = this.t / 1.6
    if (d >= 1) {
      this.mesh.visible = false
      this.t = -1
      return
    }
    const s = 120 + d * 4200
    this.mesh.scale.setScalar(s)
    this.mat.opacity = (1 - d) * (1 - d) * 0.24
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mat.dispose()
  }
}

/* ------------------------------------------------------------------ */
/* Vent lava fountain                                                  */
/* ------------------------------------------------------------------ */

interface JetParticle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  life: number
  size: number
  alive: boolean
  heat: number
}

/**
 * The incandescent fountain inside the crater. This is deliberately separate
 * from the ballistic bombs: a fountain is a dense, near-vertical jet of
 * molten clots, whereas bombs are sparse, wide-ranging arcs. Every style gets
 * one, scaled by explosivity and viscosity.
 */
export class LavaJet {
  points: THREE.Points
  molten: THREE.InstancedMesh
  readonly emissionLights = Array.from({ length: 2 }, () => new THREE.PointLight(0xff792b, 0, 1200, 2))
  private readonly emissionScores = new Float32Array(2)
  private moltenDummy = new THREE.Object3D()
  private readonly moltenAxis = new THREE.Vector3(0, 1, 0)
  private readonly moltenDirection = new THREE.Vector3()
  private readonly moltenColor = new THREE.Color()
  private velocities: Float32Array
  private mat: THREE.ShaderMaterial
  private u: Record<string, THREE.IUniform>
  private parts: JetParticle[] = []
  private positions: Float32Array
  private colors: Float32Array
  private sizes: Float32Array
  private alphas: Float32Array
  private accumulator = 0
  private rate = 0
  private power = 0
  private rateMultiplier = 1
  private spread = 0.4
  private vents: THREE.Vector3[] = []
  private rnd = mulberry32(3311)
  active = false
  private time = 0
  private ventActivity: number[] = []

  constructor(assets: AssetLibrary, count = 6000) {
    this.positions = new Float32Array(count * 3)
    this.velocities = new Float32Array(count * 3)
    this.colors = new Float32Array(count * 3)
    this.sizes = new Float32Array(count)
    this.alphas = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      this.parts.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        age: 0, life: 1, size: 10, alive: false, heat: 1,
      })
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1))
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3000, 0), 30000)
    geo.setAttribute('aVelocity', new THREE.BufferAttribute(this.velocities, 3))

    this.u = { ...THREE.UniformsLib.fog, tPuff: { value: assets.puff }, uScale: { value: 1200 } }
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aVelocity;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        varying vec2 vDirection;
        varying float vAspect;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec4 mvPosition=mv;
          #include <fog_vertex>
          vec2 velocity = (modelViewMatrix * vec4(aVelocity, 0.0)).xy;
          vDirection = normalize(velocity + vec2(0.0001));
          float streak = aSize + min(length(velocity) * 0.012, 4.0);
          vAspect = clamp(aSize / max(streak, 0.01), 0.08, 1.0);
          gl_PointSize = clamp(streak * uScale / max(-mv.z, 1.0), 1.0, 110.0);
          gl_Position = projectionMatrix * mv;
          vColor = aColor;
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D tPuff;
        varying vec3 vColor;
        varying float vAlpha;
        varying vec2 vDirection;
        varying float vAspect;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          vec2 along = vec2(dot(q, vDirection), dot(q, vec2(-vDirection.y, vDirection.x)));
          along.y /= vAspect;
          float r2 = dot(along, along);
          if (r2 > 1.0) discard;
          float core = 1.0 - smoothstep(0.02, 0.28, r2);
          float a = (exp(-r2 * 4.0) * 0.4 + core * 0.8) * vAlpha;
          if (a < 0.004) discard;
          vec3 emission=vColor*(1.+core*2.2);
          #ifdef USE_FOG
            #ifdef FOG_EXP2
            emission*=exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
            #else
            emission*=1.-smoothstep(fogNear,fogFar,vFogDepth);
            #endif
          #endif
          gl_FragColor = vec4(emission, a);
        }
      `,
    })
    this.mat.toneMapped = false

    this.points = new THREE.Points(geo, this.mat)
    this.points.frustumCulled = false
    this.points.visible = false
    // Draw incandescent particles before the dense ash column, so bloom is
    // generated from their smoke-attenuated radiance rather than on top of it.
    this.points.renderOrder = 2

    // Connected elongated molten clots form the body of the fountain. The
    // existing point particles remain as small sparks around these 3D blobs.
    this.molten = new THREE.InstancedMesh(
      rockGeometry(3311),
      moltenMaterial(),
      Math.min(count, 640),
    )
    this.molten.frustumCulled = false
    this.molten.visible = false
    this.molten.castShadow = true
    for (let i = 0; i < this.molten.count; i++) this.molten.setColorAt(i, new THREE.Color(1, 0.28, 0.015))
  }

  private fissure = false

  start(vents: THREE.Vector3[], intensity: number, rate: number, power: number, spread: number, fissure=false) {
    this.fissure=fissure
    for (const particle of this.parts) particle.alive = false
    this.alphas.fill(0)
    this.points.geometry.attributes.aAlpha.needsUpdate = true
    this.moltenDummy.scale.setScalar(0)
    this.moltenDummy.updateMatrix()
    for (let i = 0; i < this.molten.count; i++) this.molten.setMatrixAt(i, this.moltenDummy.matrix)
    this.molten.instanceMatrix.needsUpdate = true
    this.vents = vents.length ? vents : [new THREE.Vector3(0, 0, 0)]
    this.rate = rate
    this.rateMultiplier = 1
    this.power = power
    this.spread = spread
    this.accumulator = 0
    this.active = true
    this.points.visible = true
    this.molten.visible = true
    this.syncColumns()
    this.time = 0
    void intensity
  }

  setVents(vents: THREE.Vector3[]) {
    if (vents.length) {
      this.vents = vents
      this.syncColumns()
    }
  }

  private syncColumns() {
    this.ventActivity.length = this.vents.length
    this.vents.forEach((_, i) => {
      this.ventActivity[i] = ventActivity(i, this.time)
    })
  }

  setRateMultiplier(multiplier: number) {
    this.rateMultiplier = Math.max(0, multiplier)
  }

  /** The same vent pulses used to spawn the visible molten jet. */
  get dischargeActivity() {
    if (!this.active || !this.vents.length) return 0
    const activity = this.ventActivity.reduce((sum, value) => sum + value, 0) / this.vents.length
    return clamp(this.rateMultiplier * (0.2 + activity * 1.5) / 1.7, 0, 1)
  }

  update(dt: number, time: number) {
    if (!this.active) return
    this.time = time
    this.emissionScores.fill(0)
    for (const light of this.emissionLights) light.intensity = 0
    this.syncColumns()
    const activity = this.ventActivity.reduce((sum, value) => sum + value, 0) / Math.max(1, this.vents.length)
    this.accumulator += this.rate * this.rateMultiplier * (0.2 + activity * 1.5) * dt
    const spawn = Math.min(500, Math.floor(this.accumulator))
    this.accumulator -= spawn
    const rnd = this.rnd
    let spawned = 0
    for (let i = 0; i < this.parts.length && spawned < spawn; i++) {
      const p = this.parts[i]
      if (p.alive) continue
      let ventIndex = Math.floor(rnd() * this.vents.length)
      for (let attempt = 0; attempt < 3; attempt++) {
        const candidate = Math.floor(rnd() * this.vents.length)
        if (rnd() < this.ventActivity[candidate]) { ventIndex = candidate; break }
      }
      // Summit eruptions have one dominant molten core and a few subsidiary
      // vents. Equal allocation made the fountain look like scattered sparks.
      if (this.vents.length > 1 && this.vents.length <= 4 && rnd() < 0.60) ventIndex = 0
      const vent = this.vents[ventIndex]
      p.alive = true
      const a = rnd() * Math.PI * 2
      const r = rnd() * rnd() * (this.fissure ? 11 : 55)
      p.x = vent.x + Math.cos(a) * r
      p.y = vent.y + 6 + rnd() * 18
      p.z = vent.z + Math.sin(a) * r
      if (this.fissure) {
        p.z+=(rnd()-.5)*(this.vents.length>4 ? 54 : 19)
        p.y=vent.y+2
      }
      const central = rnd() < 0.68
      const side = central ? 0.08 + rnd() * 0.18 : this.spread
      p.vx = Math.cos(a) * this.power * side * (0.25 + rnd() * 0.9)
      p.vz = Math.sin(a) * this.power * side * (0.25 + rnd() * 0.9)
      p.vy = this.power * (central ? 1.1 + rnd() * 1.0 : 0.55 + rnd() * 0.9)
      if (this.fissure) p.vy*=.66+.48*this.ventActivity[ventIndex]+.28*(1-smoothstep(2,16,this.vents.length))
      p.age = 0
      p.life = 1.1 + rnd() * 2.6
      p.size = rnd() < 0.85 ? 0.7 + rnd() * 2.1 : 2.8 + rnd() * 3.8
      p.heat = 0.65 + rnd() * 0.35
      spawned++
    }

    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]
      if (!p.alive) continue
      p.age += dt
      if (p.age > p.life) {
        p.alive = false
        this.alphas[i] = 0
        if (i < this.molten.count) {
          this.moltenDummy.scale.setScalar(0)
          this.moltenDummy.updateMatrix()
          this.molten.setMatrixAt(i, this.moltenDummy.matrix)
        }
        continue
      }
      p.vy -= 24 * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.z += p.vz * dt
      const lifeN = p.age / p.life
      this.positions[i * 3] = p.x
      this.positions[i * 3 + 1] = p.y
      this.positions[i * 3 + 2] = p.z
      this.velocities.set([p.vx, p.vy, p.vz], i * 3)
      // White-hot at birth, orange through the arc, dull red as it falls.
      const h = p.heat * (1 - smoothstep(.35, 1, lifeN))
      this.colors[i * 3] = h * (2 + h * 6)
      this.colors[i * 3 + 1] = h * (.04 + h * 2.8)
      this.colors[i * 3 + 2] = h * (.002 + h * h * .45)
      this.sizes[i] = p.size * (1.0 - lifeN * 0.5)
      this.alphas[i] = Math.pow(1 - lifeN, 1.4) * 0.85
      if (i < this.molten.count) {
        const dummy = this.moltenDummy
        dummy.position.set(p.x, p.y, p.z)
        this.moltenDirection.set(p.vx, p.vy, p.vz).normalize()
        dummy.quaternion.setFromUnitVectors(this.moltenAxis, this.moltenDirection)
        const radius = (1.8 + p.size * 0.90) * Math.min(1, (1 - lifeN) * 4)
        dummy.scale.set(radius * (0.85 + p.heat * 0.3), radius * (1.0 + p.heat * 0.25), radius)
        dummy.updateMatrix()
        this.molten.setMatrixAt(i, dummy.matrix)
        this.moltenColor.setRGB(.15 + h * 2.8, .012 + h * h * .8, .001 + h * h * h * .12)
        this.molten.setColorAt(i, this.moltenColor)
        const slot = i % this.emissionLights.length
        const thermal = lavaRadiance(h)
        const score = thermal.power * p.size
        if (score > this.emissionScores[slot]) {
          this.emissionScores[slot] = score
          const light = this.emissionLights[slot]
          light.position.set(p.x, p.y, p.z)
          light.intensity = thermal.power * 1e5
          light.color.setRGB(1, .1 + thermal.warmth * .3, .01 + thermal.warmth * .05)
        }
      }
    }

    this.points.geometry.attributes.position.needsUpdate = true
    this.points.geometry.attributes.aColor.needsUpdate = true
    this.points.geometry.attributes.aSize.needsUpdate = true
    this.points.geometry.attributes.aAlpha.needsUpdate = true
    this.molten.instanceMatrix.needsUpdate = true
    this.molten.instanceColor!.needsUpdate = true
    this.points.geometry.attributes.aVelocity.needsUpdate = true
  }

  stop() {
    this.active = false
    this.points.visible = false
    this.molten.visible = false
    for (const light of this.emissionLights) light.intensity = 0
  }

  dispose() {
    this.points.geometry.dispose()
    this.mat.dispose()
    this.molten.geometry.dispose()
    ;(this.molten.material as THREE.Material).dispose()
    for (const light of this.emissionLights) { light.removeFromParent(); light.dispose() }
  }
}

/* ------------------------------------------------------------------ */
/* Ballistic rock debris                                               */
/* ------------------------------------------------------------------ */

interface Chunk {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  rx: number
  ry: number
  rz: number
  sx: number
  sy: number
  sz: number
  spin: number
  scale: number
  age: number
  life: number
  alive: boolean
}

/**
 * Blocks of the cone thrown out by an explosive opening. These are real
 * geometry, not sprites, so they catch the sun and read as rock.
 */
export class Debris {
  mesh: THREE.InstancedMesh
  private chunks: Chunk[] = []
  private dummy = new THREE.Object3D()
  private rnd = mulberry32(8123)
  active = false
  private terrain: Terrain | null = null
  private forming = false

  constructor(scene: THREE.Scene, count = 220) {
    const geo = rockGeometry(8123)
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2a2724,
      roughness: 0.94,
      metalness: 0,
      vertexColors: true,
    })
    this.mesh = new THREE.InstancedMesh(geo, mat, count)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    for (let i = 0; i < count; i++) {
      this.chunks.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, sx: 0, sy: 0, sz: 0,
        spin: 0, scale: 1, age: 0, life: 0, alive: false,
      })
      this.mesh.setColorAt(i, new THREE.Color().setHSL(0.07 + this.rnd() * 0.04, 0.08, 0.32 + this.rnd() * 0.23))
    }
    scene.add(this.mesh)
  }

  start(ventY: number, intensity: number, count: number, terrain: Terrain, forming = false) {
    this.terrain = terrain
    this.forming = forming
    const rnd = this.rnd
    let made = 0
    for (let i = 0; i < this.chunks.length && made < count; i++) {
      const c = this.chunks[i]
      c.alive = true
      const a = rnd() * Math.PI * 2
      const r = rnd() * 120
      c.x = Math.cos(a) * r
      c.y = ventY + 20 + rnd() * 80
      c.z = Math.sin(a) * r
      const power = 90 + rnd() * 260 * (0.5 + intensity)
      c.vx = Math.cos(a) * power * (0.35 + rnd() * 0.7)
      c.vz = Math.sin(a) * power * (0.35 + rnd() * 0.7)
      c.vy = power * (0.7 + rnd() * 0.9)
      c.rx = rnd() * 6.28
      c.ry = rnd() * 6.28
      c.rz = rnd() * 6.28
      c.spin = (rnd() - 0.5) * 5
      c.scale = 8 + Math.pow(rnd(), 2.2) * 95
      c.sx = c.scale * (0.7 + rnd() * 0.8)
      c.sy = c.scale * (0.6 + rnd() * 0.7)
      c.sz = c.scale * (0.7 + rnd() * 0.8)
      c.age = 0
      c.life = 4 + rnd() * 5
      made++
    }
    this.mesh.count = this.chunks.length
    this.mesh.visible = true
    this.active = true
  }

  update(dt: number) {
    if (!this.active) return
    const d = this.dummy
    let alive = 0
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i]
      if (!c.alive) {
        d.position.set(0, -99999, 0)
        d.scale.setScalar(0)
        d.updateMatrix()
        this.mesh.setMatrixAt(i, d.matrix)
        continue
      }
      c.age += dt
      c.vy -= 30 * dt
      c.x += c.vx * dt
      c.y += c.vy * dt
      c.z += c.vz * dt
      c.rx += c.spin * dt
      c.ry += c.spin * 0.7 * dt
      c.rz += c.spin * 1.3 * dt
      if (this.terrain && c.vy < 0) {
        const g = this.forming
          ? this.terrain.analyticProgress(c.x, c.z)
          : this.terrain.analytic(c.x, c.z)
        if (c.y < g + c.scale * 0.5) {
          c.y = g + c.scale * 0.5
          c.vy = 0
          c.vx *= 0.5
          c.vz *= 0.5
          c.spin *= 0.5
        }
      }
      if (c.age > c.life) {
        c.alive = false
        continue
      }
      alive++
      const fade = c.age > c.life - 1 ? Math.max(0, c.life - c.age) : 1
      d.position.set(c.x, c.y, c.z)
      d.rotation.set(c.rx, c.ry, c.rz)
      d.scale.set(c.sx * fade, c.sy * fade, c.sz * fade)
      d.updateMatrix()
      this.mesh.setMatrixAt(i, d.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
    if (alive === 0) {
      this.active = false
      this.mesh.visible = false
    }
  }

  stop() {
    this.active = false
    this.mesh.visible = false
  }

  dispose() {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
  }
}
