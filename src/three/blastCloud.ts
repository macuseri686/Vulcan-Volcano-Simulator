import * as THREE from 'three'
import { mulberry32 } from '../lib/noise'
import type { AssetLibrary } from './textures'

/** Short-lived expanding ash cloud, separate from the sustained column. */
export class BlastCloud {
  readonly points: THREE.Points
  private readonly material: THREE.ShaderMaterial
  private age = -1
  private readonly uniforms: Record<string, THREE.IUniform>

  constructor(assets: AssetLibrary) {
    const count = 2400
    const rnd = mulberry32(3819)
    const seeds = new Float32Array(count * 4)
    for (let i = 0; i < seeds.length; i++) seeds[i] = rnd()
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4))
    this.uniforms = {
      ...THREE.UniformsLib.fog,
      uAge: { value: 0 },
      uVent: { value: new THREE.Vector3() },
      uStrength: { value: 1 },
      uScale: { value: 1200 },
      tPuff: { value: assets.puff },
    }
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute vec4 aSeed;
        uniform float uAge;
        uniform vec3 uVent;
        uniform float uStrength;
        uniform float uScale;
        varying float vAlpha;
        varying float vShade;
        void main() {
          float elapsed = max(0.0, uAge - aSeed.w * 0.7);
          float a = aSeed.x * 6.2831853;
          float speed = (180.0 + aSeed.y * 310.0) * uStrength;
          float distance = speed * elapsed / (1.0 + elapsed * 0.08);
          // One flank receives the directed blast; the rest expands around
          // the crater and rolls upward as a buoyant ash-rich cloud.
          vec3 p = uVent + vec3(
            cos(a) * distance * 0.65 + distance * 0.52,
            elapsed * (110.0 + aSeed.z * 220.0) + sin(aSeed.y * 9.0) * elapsed * 30.0,
            sin(a) * distance * 0.65
          );
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          float size = (130.0 + elapsed * 115.0) * (0.7 + aSeed.z * 0.9) * uStrength;
          gl_PointSize = clamp(size * uScale / max(-mvPosition.z, 1.0), 1.0, 900.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          vAlpha = smoothstep(0.0, 0.5, elapsed) * (1.0 - smoothstep(5.0, 10.0, uAge)) * (0.035 + aSeed.y * 0.025);
          vShade = aSeed.y;
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D tPuff;
        varying float vAlpha;
        varying float vShade;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          if (dot(p, p) > 1.0) discard;
          vec4 puff = texture2D(tPuff, gl_PointCoord);
          float alpha = puff.a * vAlpha;
          if (alpha < 0.002) discard;
          float light = 0.55 + puff.r * 0.7 + max(0.0, -p.y) * 0.16;
          vec3 ash = mix(vec3(0.075, 0.065, 0.055), vec3(0.28, 0.25, 0.22), vShade);
          gl_FragColor = vec4(ash * light, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    })
    this.points = new THREE.Points(geometry, this.material)
    this.points.frustumCulled = false
    this.points.visible = false
    this.points.renderOrder = 2
  }

  start(ventY: number, intensity: number) {
    this.age = 0
    this.uniforms.uVent.value.set(0, ventY + 100, 0)
    this.uniforms.uStrength.value = 0.75 + intensity * 0.8
    this.points.visible = true
  }

  update(dt: number, scale: number) {
    if (this.age < 0) return
    this.age += dt
    this.uniforms.uAge.value = this.age
    this.uniforms.uScale.value = scale
    if (this.age >= 10) this.stop()
  }

  stop() {
    this.age = -1
    this.points.visible = false
  }

  dispose() {
    this.points.geometry.dispose()
    this.material.dispose()
  }
}
