import * as THREE from 'three'
import { GlassRain } from '../lib/glassRain'
import type { GlassPanel } from '../lib/glassPanels'
import type { WeatherKind } from '../sim/lighting'
import { FrostGlass } from './frostGlass'

/**
 * Codrops-style normal-map refraction of the *live* scene, not a screenshot.
 * Microbeads/trails persist on a small canvas; larger beads are simulated at
 * 30 Hz and composited into a capped texture. No extra WebGL context or pass.
 */
export class RainGlass {
  private canvas = document.createElement('canvas')
  private film = document.createElement('canvas')
  private sprite = this.makeSprite()
  private context = this.canvas.getContext('2d')!
  private filmContext = this.film.getContext('2d')!
  private texture = new THREE.CanvasTexture(this.canvas)
  private rain = new GlassRain()
  private width = 1
  private height = 1
  private scale = 1
  private target = 0
  private wet = 0
  private frostTarget = 0
  private frost = 0
  private ice = new FrostGlass()
  private elapsed = 0
  private micro = 0
  private painted = false
  private motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  readonly uniforms = {
    tGlass: { value: this.texture },
    uGlassWet: { value: 0 },
    uGlassFrost: { value: 0 },
    tFrost: { value: this.ice.texture },
    uGlassSize: { value: new THREE.Vector2(1, 1) },
    uGlassPanels: { value: Array.from({ length: 8 }, () => new THREE.Vector4(-2, -2, -2, -2)) },
    uGlassPanelCount: { value: 0 },
  }

  constructor() {
    this.texture.generateMipmaps = false
    this.texture.minFilter = THREE.LinearFilter
    this.texture.magFilter = THREE.LinearFilter
  }

  setWeather(weather: WeatherKind) {
    this.target = weather === 'storm' ? 1 : 0
    this.frostTarget = weather === 'snow' ? 1 : 0
  }

  setPanels(panels: GlassPanel[]) {
    this.ice.setPanels(panels)
    this.uniforms.uGlassPanelCount.value = Math.min(8, panels.length)
    panels.slice(0, 8).forEach((r, i) => {
      this.uniforms.uGlassPanels.value[i].set(r.left, 1 - r.bottom, r.right, 1 - r.top)
    })
  }

  setSize(width: number, height: number) {
    if (width === this.width && height === this.height) return
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.uniforms.uGlassSize.value.set(this.width, this.height)
    this.ice.setSize(this.width, this.height)
    this.scale = Math.min(0.8, 1024 / this.width, 768 / this.height)
    this.canvas.width = this.film.width = Math.max(1, Math.round(this.width * this.scale))
    this.canvas.height = this.film.height = Math.max(1, Math.round(this.height * this.scale))
    this.rain.clear()
    this.micro = 0
    this.painted = false
    this.texture.needsUpdate = true
  }

  update(dt: number) {
    dt = Math.min(0.1, Math.max(0, dt))
    this.wet += (this.target - this.wet) * (1 - Math.exp(-dt * (this.target ? 0.8 : 0.45)))
    this.uniforms.uGlassWet.value = this.wet < 0.002 ? 0 : this.wet
    if (this.frostTarget || this.frost > 0.002) this.ice.update()
    // Calculate the complete mask first, then fade the whole pane together.
    const frostTarget = this.frostTarget && this.ice.ready ? 1 : 0
    this.frost += (frostTarget - this.frost) * (1 - Math.exp(-dt * (frostTarget ? 0.38 : 0.6)))
    this.uniforms.uGlassFrost.value = this.frost < 0.002 ? 0 : this.frost
    if (!this.target && this.wet < 0.002) {
      if (this.painted) {
        this.context.clearRect(0, 0, this.canvas.width, this.canvas.height)
        this.filmContext.clearRect(0, 0, this.film.width, this.film.height)
        this.rain.clear()
        this.micro = 0
        this.painted = false
        this.texture.needsUpdate = true
      }
      return
    }
    this.elapsed += dt
    if (this.elapsed < 1 / 30) return
    const step = this.elapsed
    this.elapsed = 0
    this.rain.step(step, this.width, this.height, this.target, !this.motion.matches)
    const f = this.filmContext
    // Trails and microdroplets evaporate, including when weather turns clear.
    f.globalCompositeOperation = 'destination-out'
    f.fillStyle = `rgba(0,0,0,${Math.min(1, step * 0.3)})`
    f.fillRect(0, 0, this.film.width, this.film.height)
    f.globalCompositeOperation = 'source-over'
    this.micro += step * this.target * 95
    while (this.micro >= 1) {
      this.micro--
      const x = Math.random() * this.width, y = Math.random() * this.height
      this.draw(f, x, y, 0.6 + Math.random() * 1.2, 1)
    }
    for (const drop of this.rain.drops) if (drop.speed > 0 && !this.motion.matches) {
      const x = drop.x * this.scale, y = drop.y * this.scale
      const length = drop.speed * step * this.scale
      // A descending bead wipes the fine condensation and leaves a thin,
      // translucent runnel. Blue=0 distinguishes trails from raised lenses.
      f.globalCompositeOperation = 'destination-out'
      f.lineWidth = drop.radius * this.scale * 1.5
      f.lineCap = 'round'
      f.strokeStyle = '#000'
      f.beginPath(); f.moveTo(x, y - length); f.lineTo(x, y); f.stroke()
      f.globalCompositeOperation = 'source-over'
      f.lineWidth = Math.max(0.8, drop.radius * this.scale * 0.25)
      f.strokeStyle = 'rgba(128,128,0,0.55)'
      f.beginPath(); f.moveTo(x, y - length - 1); f.lineTo(x, y); f.stroke()
    }
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.context.drawImage(this.film, 0, 0)
    for (const drop of this.rain.drops) {
      this.context.globalAlpha = Math.min(1, drop.age * 3)
      this.draw(this.context, drop.x, drop.y, drop.radius, 1 + Math.min(0.7, drop.speed / 250))
    }
    this.context.globalAlpha = 1
    this.painted = true
    this.texture.needsUpdate = true
  }

  private draw(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, stretch: number) {
    const size = r * 2 * this.scale
    ctx.drawImage(this.sprite, (x - r) * this.scale, (y - r * stretch) * this.scale, size, size * stretch)
  }

  private makeSprite() {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const ctx = canvas.getContext('2d')!
    const image = ctx.createImageData(64, 64)
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const nx = (x + 0.5) / 32 - 1, ny = (y + 0.5) / 32 - 1
      const r = Math.hypot(nx, ny)
      const i = (y * 64 + x) * 4
      // R/G are the lens normals, B the rounded surface, A a soft meniscus.
      image.data[i] = (nx * 0.5 + 0.5) * 255
      image.data[i + 1] = (-ny * 0.5 + 0.5) * 255
      image.data[i + 2] = Math.sqrt(Math.max(0, 1 - r * r)) * 255
      image.data[i + 3] = Math.min(1, Math.max(0, (1 - r) * 14)) * 255
    }
    ctx.putImageData(image, 0, 0)
    return canvas
  }

  dispose() { this.texture.dispose(); this.ice.dispose(); this.rain.clear() }
}

/** Called inside the existing grading shader, entirely beneath DOM UI.
 * Rectangle SDFs form exterior-only condensation halos; the screen center
 * remains clear apart from occasional sharply refracting beads.
 */
export const RAIN_GLASS_GLSL = /* glsl */ `
  uniform sampler2D tGlass;
  uniform float uGlassWet;
  uniform float uGlassFrost;
  uniform sampler2D tFrost;
  uniform vec2 uGlassSize;
  uniform vec4 uGlassPanels[8];
  uniform int uGlassPanelCount;

  // Smooth gradient noise on a simplex lattice, evaluated per fragment.
  // Unlike interpolated square-cell value noise, this has no axis-aligned
  // plateaus that look like enlarged pixels beneath the condensation blur.
  float glassSimplex(vec2 p) {
    const float skew = 0.366025404;
    const float unskew = 0.211324865;
    vec2 cell = floor(p + (p.x + p.y) * skew);
    vec2 a = p - cell + (cell.x + cell.y) * unskew;
    vec2 corner = a.x > a.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec2 b = a - corner + unskew;
    vec2 c = a - 1.0 + 2.0 * unskew;
    vec3 angles = vec3(vhash(cell), vhash(cell + corner), vhash(cell + 1.0)) * 6.283185307;
    vec3 gradient = vec3(
      dot(vec2(cos(angles.x), sin(angles.x)), a),
      dot(vec2(cos(angles.y), sin(angles.y)), b),
      dot(vec2(cos(angles.z), sin(angles.z)), c));
    vec3 weight = max(vec3(0.5) - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
    weight *= weight;
    weight *= weight;
    return clamp(0.5 + 35.0 * dot(weight, gradient), 0.0, 1.0);
  }

  float glassBox(vec2 p, vec4 rect) {
    vec2 q = abs(p - (rect.xy + rect.zw) * 0.5) - (rect.zw - rect.xy) * 0.5;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  }

  vec3 rainGlass(vec3 scene, vec2 uv) {
    if (max(uGlassWet, uGlassFrost) < 0.002) return scene;
    vec2 px = uv * uGlassSize;
    // Warp the *boundary*, not just its opacity: cold glass fogs in uneven
    // blooms and fingers rather than a mathematically straight inset.
    float broad = glassSimplex(px * 0.0035 + vec2(37.0, 9.0));
    // Gentle, low-frequency warping: strong warps and fine octaves produce
    // branching frost-like filaments rather than soft liquid condensation.
    vec2 warped = px + (broad - 0.5) * vec2(22.0, -18.0);
    mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
    float medium = glassSimplex(turn * warped * 0.008 + vec2(5.0, 61.0));
    float bloom = broad * 0.75 + medium * 0.25;
    // Pronounced, broad lobes rather than a nearly constant-width band.
    // Keep this variation in the boundary and low-frequency density, not
    // fine detail that would read as frost.
    float boundary = (broad - 0.5) * 230.0 + (medium - 0.5) * 60.0;
    vec2 edge = min(px, uGlassSize - px);
    float nearest = min(edge.x, edge.y);
    float frame = 1.0 - smoothstep(4.0, 135.0 + medium * 50.0, min(edge.x, edge.y) + boundary);
    float halo = 0.0;
    float outside = 1.0;
    for (int i = 0; i < 8; i++) {
      if (i >= uGlassPanelCount) break;
      vec4 rect = uGlassPanels[i] * uGlassSize.xyxy;
      float d = glassBox(px, rect);
      if (uGlassFrost > 0.002 && d > 0.0 && d < nearest) {
        nearest = d;
      }
      outside *= smoothstep(0.0, 3.0, d);
      float warpedDistance = max(0.0, d + boundary * 0.7);
      halo = max(halo, (1.0 - smoothstep(2.0, 44.0 + medium * 35.0, warpedDistance)) * step(0.0, d));
    }
    if (outside < 0.001) return scene;
    if (uGlassFrost > 0.002) {
      // The mask contains actual recursively branching ice needles. Its
      // silhouettes define the frost edge; noise only varies the thin film.
      float crystals = texture2D(tFrost, uv).a;
      // Keep the seam densely frosted while progressively thinning and
      // fading the fronds, rather than giving their distant tips equal weight.
      crystals *= 1.0 - smoothstep(16.0, 165.0 + broad * 35.0, nearest);
      // A rounded corner vignette, not an equal-width rectangular frame.
      vec2 cornerUV = abs(uv * 2.0 - 1.0);
      float corners = smoothstep(0.12, 0.8, cornerUV.x * cornerUV.y);
      float cornerWeight = 0.22 + corners * 0.78;
      float rime = (1.0 - smoothstep(2.0, 12.0 + broad * 12.0, nearest)) * (0.1 + medium * 0.12);
      float coverage = max(crystals, rime) * uGlassFrost * outside * cornerWeight;
      if (coverage > 0.005) {
        // The baked dendrites double as a microscopic ice height field.
        // Explicit finite differences stay well-defined inside this sparse
        // branch, unlike screen derivatives in nonuniform control flow.
        vec2 stepUV = vec2(1.4) / uGlassSize;
        vec2 slope = vec2(
          texture2D(tFrost, uv + vec2(stepUV.x, 0.0)).a
            - texture2D(tFrost, uv - vec2(stepUV.x, 0.0)).a,
          texture2D(tFrost, uv + vec2(0.0, stepUV.y)).a
            - texture2D(tFrost, uv - vec2(0.0, stepUV.y)).a);
        vec3 normal = normalize(vec3(-slope * 2.2, 0.65));
        vec2 offset = -normal.xy * vec2(13.0, 16.0) / uGlassSize;
        vec2 refractedUV = clamp(uv + offset, 0.001, 0.999);
        vec3 transmitted = texture2D(tDiffuse, refractedUV).rgb;
        // Very small dispersion, not a rainbow outline. All channels sample
        // the live scene so lava and lightning can shine through the ice.
        transmitted.r = texture2D(tDiffuse, clamp(uv + offset * 1.035, 0.001, 0.999)).r;
        transmitted.b = texture2D(tDiffuse, clamp(uv + offset * 0.965, 0.001, 0.999)).b;
        float facet = clamp(length(slope) * 2.0, 0.0, 1.0);
        vec3 halfLight = normalize(vec3(-0.4, 0.65, 1.65));
        float glint = pow(max(0.0, dot(normal, halfLight)), 28.0) * facet;
        float rim = pow(max(0.0, 1.0 - normal.z), 1.5);
        // Mostly transmitting ice, with a light frosted body and reflective
        // crystal edges instead of the previous opaque blue-white paint.
        vec3 ice = mix(transmitted, vec3(0.94, 0.97, 1.0), 0.46 + crystals * 0.16);
        ice += vec3(0.28, 0.33, 0.36) * rim + vec3(0.6, 0.68, 0.73) * glint;
        scene = mix(scene, ice, coverage * 0.96);
      }
    }
    if (uGlassWet < 0.002) return scene;
    vec4 water = texture2D(tGlass, uv);
    if (max(frame, halo) < 0.005 && water.a < 0.01) return scene;
    float lens = smoothstep(0.12, 0.5, water.b) * water.a;
    float runnel = water.a * (1.0 - smoothstep(0.02, 0.2, water.b));
    // Keep the film continuous, with soft density changes instead of
    // thresholded holes and high-frequency crystalline-looking veins.
    float density = mix(0.35, 1.0, smoothstep(0.12, 0.85, medium * 0.75 + bloom * 0.25));
    float mist = max(frame * 0.86, halo * 0.8) * density;
    mist *= uGlassWet * outside * (1.0 - lens * 0.88) * (1.0 - runnel * 0.8);
    if (mist > 0.015) {
      // Bounded nine-tap blur, only in the cold perimeter bands. CSS-sized
      // offsets are independent of adaptive rendering resolution.
      vec2 b = vec2(7.0 + mist * 8.0) / uGlassSize;
      vec3 blur = texture2D(tDiffuse, uv).rgb * 0.2;
      blur += texture2D(tDiffuse, uv + vec2(b.x, 0.0)).rgb * 0.12;
      blur += texture2D(tDiffuse, uv - vec2(b.x, 0.0)).rgb * 0.12;
      blur += texture2D(tDiffuse, uv + vec2(0.0, b.y)).rgb * 0.12;
      blur += texture2D(tDiffuse, uv - vec2(0.0, b.y)).rgb * 0.12;
      blur += texture2D(tDiffuse, uv + b * 0.707).rgb * 0.08;
      blur += texture2D(tDiffuse, uv - b * 0.707).rgb * 0.08;
      blur += texture2D(tDiffuse, uv + vec2(b.x, -b.y) * 0.707).rgb * 0.08;
      blur += texture2D(tDiffuse, uv + vec2(-b.x, b.y) * 0.707).rgb * 0.08;
      scene = mix(scene, blur * 0.88 + vec3(0.105, 0.135, 0.145), mist * 0.72);
      scene += vec3(0.1, 0.135, 0.15) * mist * 0.16;
    }
    if (runnel > 0.02) {
      // Fine wet tracks catch a hairline of sky light even in the clear
      // center of the pane, rather than only erasing the edge condensation.
      vec2 slope = vec2(
        texture2D(tGlass, uv + vec2(2.0 / uGlassSize.x, 0.0)).a - water.a,
        texture2D(tGlass, uv + vec2(0.0, 2.0 / uGlassSize.y)).a - water.a);
      vec2 offset = slope * 16.0 / uGlassSize;
      vec3 track = texture2D(tDiffuse, clamp(uv + offset, 0.001, 0.999)).rgb;
      track += vec3(0.13, 0.17, 0.18) * min(1.0, length(slope) * 5.0);
      scene = mix(scene, track, runnel * uGlassWet * outside * 0.55);
    }
    if (lens > 0.01) {
      vec2 normal = (water.rg - 0.5) * 2.0;
      // Clear water transmits most local light. Keep some inverted refraction
      // without pulling a dark mountain silhouette across the entire bead.
      vec2 offset = -normal * vec2(16.0, 21.0) / uGlassSize;
      vec3 refracted = texture2D(tDiffuse, clamp(uv + offset, 0.001, 0.999)).rgb;
      vec3 local = texture2D(tDiffuse, uv).rgb;
      refracted = mix(local, refracted, 0.62);
      float rim = pow(1.0 - water.b, 2.0);
      float glint = pow(max(0.0, dot(normal, normalize(vec2(-0.55, 0.83)))), 8.0);
      refracted = refracted * (1.02 - rim * 0.045) + glint * vec3(0.72, 0.8, 0.82);
      refracted += vec3(0.028, 0.038, 0.042) * (0.45 + rim);
      vec2 highlight = normal - vec2(-0.32, 0.48);
      refracted += exp(-dot(highlight, highlight) * 45.0) * vec3(0.24, 0.29, 0.31);
      scene = mix(scene, refracted, lens * uGlassWet * outside);
    }
    return scene;
  }
`
