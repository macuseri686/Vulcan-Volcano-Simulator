import * as THREE from 'three'
import type { AssetLibrary } from './textures'
import { GLSL_NOISE, mulberry32 } from '../lib/noise'

/** Expanding, raised wave front and stylized spray sharing the ocean wave state. */
export class Tsunami {
  readonly group = new THREE.Group()
  private readonly wave: THREE.Mesh
  private readonly spray: THREE.Points
  private readonly waveMaterial: THREE.ShaderMaterial
  private readonly sprayMaterial: THREE.ShaderMaterial

  constructor(uniforms: Record<string, THREE.IUniform>, assets: AssetLibrary) {
    const angles = 320, rows = 16
    const positions: number[] = [], params: number[] = [], indices: number[] = []
    for (let r = 0; r <= rows; r++) for (let i = 0; i <= angles; i++) {
      positions.push(0, 0, 0)
      params.push(i / angles * Math.PI * 2, r / rows)
      if (r < rows && i < angles) {
        const a = r * (angles + 1) + i, b = a + angles + 1
        indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('aWaveParam', new THREE.Float32BufferAttribute(params, 2))
    geometry.setIndex(indices)
    this.waveMaterial = new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `
        attribute vec2 aWaveParam;
        uniform vec4 uWave;
        uniform float uTime;
        varying float vAcross;
        varying float vHeight;
        varying vec3 vWorld;
        void main() {
          float a = aWaveParam.x, t = aWaveParam.y;
          float width = 250.0 + uWave.z * 0.018;
          float radius = max(0.0, uWave.z + (t - 0.55) * width * 2.0);
          // Square instead of pow(): a negative base is undefined in GLSL.
          float peakArg = (t - 0.62) / 0.16;
          float peak = exp(-peakArg * peakArg);
          float uneven = 0.88 + 0.12 * sin(a * 11.0 + uTime * 0.5);
          float height = peak * uWave.w * 95.0 * uneven;
          vec3 p = vec3(uWave.x + cos(a) * radius, height + 0.8, uWave.y + sin(a) * radius);
          vAcross = t;
          vHeight = peak;
          vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform vec4 uWave;
        uniform float uTime;
        uniform vec3 uSunDir;
        varying float vAcross;
        varying float vHeight;
        varying vec3 vWorld;
        ${GLSL_NOISE}
        void main() {
          float edge = smoothstep(0.0, 0.13, vAcross) * (1.0 - smoothstep(0.86, 1.0, vAcross));
          float breakup = vfbm(vWorld.xz * 0.004 + uTime * 0.018);
          float crest = smoothstep(0.70, 0.97, vHeight) * smoothstep(0.3, 0.66, breakup);
          vec3 surfaceNormal = normalize(cross(dFdy(vWorld), dFdx(vWorld)));
          if (surfaceNormal.y < 0.0) surfaceNormal = -surfaceNormal;
          float lit = 0.58 + 0.42 * max(0.0, dot(surfaceNormal, normalize(uSunDir)));
          vec3 color = mix(vec3(0.025, 0.16, 0.19) * lit, vec3(0.72, 0.83, 0.84), crest * 0.8);
          gl_FragColor = vec4(color, edge * smoothstep(0.0, 0.18, uWave.w) * 0.88);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    this.wave = new THREE.Mesh(geometry, this.waveMaterial)
    this.wave.frustumCulled = false
    this.wave.renderOrder = 3
    this.group.add(this.wave)

    const count = 1800
    const seeds = new Float32Array(count * 2)
    const random = mulberry32(7041)
    for (let i = 0; i < count; i++) {
      seeds[i * 2] = random()
      seeds[i * 2 + 1] = random()
    }
    const sprayGeometry = new THREE.BufferGeometry()
    sprayGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    sprayGeometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 2))
    this.sprayMaterial = new THREE.ShaderMaterial({
      uniforms: { uWave: uniforms.uWave, uTime: uniforms.uTime, tPuff: { value: assets.puff } },
      transparent: true, depthWrite: false,
      vertexShader: `
        attribute vec2 aSeed;
        uniform vec4 uWave;
        uniform float uTime;
        varying float vAlpha;
        void main() {
          float angle = aSeed.x * 6.2831853;
          float age = fract(uTime * 0.15 + aSeed.y);
          float radius = uWave.z + 60.0 + age * 120.0;
          vec3 p = vec3(uWave.x + cos(angle) * radius,
            40.0 + uWave.w * 75.0 + age * (130.0 + 100.0 * aSeed.y),
            uWave.y + sin(angle) * radius);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = min((70.0 + age * 120.0) * 1100.0 / max(-mv.z, 1.0), 180.0);
          gl_Position = projectionMatrix * mv;
          vAlpha = sin(age * 3.14159) * smoothstep(0.0, 0.2, uWave.w) * 0.16;
        }`,
      fragmentShader: `
        uniform sampler2D tPuff;
        varying float vAlpha;
        void main() {
          vec4 puff = texture2D(tPuff, gl_PointCoord);
          float alpha = puff.a * vAlpha;
          if (alpha < 0.003) discard;
          gl_FragColor = vec4(vec3(0.8, 0.87, 0.88) * (0.7 + puff.r * 0.3), alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    this.spray = new THREE.Points(sprayGeometry, this.sprayMaterial)
    this.spray.frustumCulled = false
    this.spray.renderOrder = 4
    this.group.add(this.spray)
    this.group.visible = false
  }

  setVisible(visible: boolean) { this.group.visible = visible }

  dispose() {
    this.wave.geometry.dispose()
    this.spray.geometry.dispose()
    this.waveMaterial.dispose()
    this.sprayMaterial.dispose()
  }
}
