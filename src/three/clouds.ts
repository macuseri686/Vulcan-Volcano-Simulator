import * as THREE from 'three'
import { clamp } from '../lib/noise'
import type { AssetLibrary } from './textures'

/**
 * A thin cirrus/cumulus deck on a camera-locked dome.
 *
 * The Preetham sky's built-in clouds are evaluated procedurally per pixel with
 * no mip filtering; at grazing angles that aliases into visible chevron rows.
 * A tiled, mip-mapped density texture projected onto a dome stays smooth and
 * gives the wide shots a sense of scale.
 */
export class CloudDeck {
  mesh: THREE.Mesh
  private uniforms: Record<string, THREE.IUniform>

  constructor(assets: AssetLibrary) {
    const geo = new THREE.SphereGeometry(1, 64, 24, 0, Math.PI * 2, 0, Math.PI * 0.58)
    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.6) },
      uSunColor: { value: new THREE.Color(0xffe9cf) },
      uShadow: { value: new THREE.Color(0x6d7280) },
      uOpacity: { value: 0.96 },
      uCoverage: { value: 0.5 },
      uScale: { value: 1.05 },
      tCloud: { value: assets.cloudField },
    }

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uShadow;
        uniform float uOpacity;
        uniform float uCoverage;
        uniform float uScale;
        uniform sampler2D tCloud;
        varying vec3 vDir;

        void main() {
          vec3 d = normalize(vDir);
          // Project the dome onto a flat cloud plane; the clamp keeps the
          // projection from exploding into streaks at the horizon.
          float h = max(d.y, 0.055);
          vec2 p = d.xz / h * uScale;
          vec3 sunDir = normalize(uSunDir);

          vec2 drift = vec2(uTime * 0.0016, uTime * 0.0007);
          // A low-frequency domain warp shears the banks into layered, wind-
          // shaped forms instead of a uniform noise carpet.
          float warp = texture2D(tCloud, p * 0.017 + drift * 0.55 + 0.13).a;
          vec2 pw = p + (warp - 0.5) * 1.1;

          float a1 = texture2D(tCloud, pw * 0.032 + drift).a;
          float a2 = texture2D(tCloud, pw * 0.082 - drift * 1.7 + vec2(0.37, 0.61)).a;
          float a3 = texture2D(tCloud, pw * 0.21 - drift * 2.4 + vec2(0.73, 0.19)).a;
          // Stretched cirrus veil riding above the cumulus deck.
          vec2 shear = pw * vec2(0.03, 0.09) + drift * 2.3;
          float cirrus = texture2D(tCloud, shear + 0.53).a;
          float dens = a1 * 0.58 + a2 * 0.26 + a3 * 0.13 + cirrus * 0.06;
          // Erode margins with the finest layer so edges fray rather than
          // ending on a clean contour.
          dens -= (1.0 - a3) * 0.05;

          float cov = smoothstep(uCoverage - 0.03, uCoverage + 0.32, dens);
          // horizonFade keeps the deck from piling up against the mountains
          float fade = smoothstep(0.12, 0.38, d.y);
          float alpha = cov * fade * uOpacity;
          if (alpha < 0.004) discard;

          float mu = clamp(dot(d, sunDir), -1.0, 1.0);
          // Dense cores are shaded from above; thin rims and the sunward face
          // pick up a silver lining.
          float top = smoothstep(0.25, 0.85, dens);
          float lit = clamp(0.26 + 0.66 * (mu * 0.5 + 0.5) - top * 0.3, 0.0, 1.0);
          vec3 col = mix(uShadow, uSunColor, lit);
          col += uSunColor * pow(max(mu, 0.0), 6.0) * (1.0 - top) * 0.55;
          col *= 0.88 + a3 * 0.24;
          // Overhead cloud is closer and brighter; the horizon deck is hazed
          // by the atmosphere.
          col *= mix(0.78, 1.04, smoothstep(0.03, 0.55, d.y));

          gl_FragColor = vec4(col, alpha);
        }
      `,
    })

    this.mesh = new THREE.Mesh(geo, mat)
    this.mesh.scale.setScalar(68000)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -9
  }

  update(time: number, camera: THREE.Camera, sunDir: THREE.Vector3, sunColor: THREE.Color, dim: number) {
    this.uniforms.uTime.value = time
    this.uniforms.uSunDir.value.copy(sunDir)
    ;(this.uniforms.uSunColor.value as THREE.Color).copy(sunColor)
    this.mesh.position.set(camera.position.x, 0, camera.position.z)
    this.uniforms.uOpacity.value = 0.93 * (1 - dim * 0.45)
  }

  setCoverage(v: number) {
    this.uniforms.uCoverage.value = clamp(v, 0, 0.98)
  }

  dispose() {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
  }
}
