import * as THREE from 'three'
import type { EnvironmentDef } from '../sim/data'
import { clamp } from '../lib/noise'
import { GLSL_NOISE } from '../lib/noise'
import type { AssetLibrary } from './textures'
import type { Terrain } from './terrain'
import { createOceanGeometry } from './oceanGeometry'
import { Tsunami } from './tsunami'

const MASK_N = 640
const MASK_EXTENT = 34000

/**
 * Ocean surface.
 *
 * The old shader was a flat sheet with a faint normal map. This one sums a
 * handful of directional swells for the large-scale shape, adds normal-map
 * ripples for the close-up, and shades with a proper Fresnel sky reflection,
 * a sun glint and depth-driven shore foam. It also carries an expanding
 * tsunami ring so an eruption in the ocean has a visible consequence.
 */
export class Water {
  mesh: THREE.Mesh
  private uniforms: Record<string, THREE.IUniform>
  private mask: THREE.DataTexture
  private terrain: Terrain
  private readonly tsunami: Tsunami

  constructor(assets: AssetLibrary, terrain: Terrain) {
    this.terrain = terrain

    const data = new Uint8Array(MASK_N * MASK_N * 4)
    this.mask = new THREE.DataTexture(data, MASK_N, MASK_N, THREE.RGBAFormat)
    this.mask.magFilter = THREE.LinearFilter
    this.mask.minFilter = THREE.LinearFilter
    this.mask.wrapS = this.mask.wrapT = THREE.ClampToEdgeWrapping
    this.mask.needsUpdate = true

    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xffe8c8) },
      uDeep: { value: new THREE.Color(0x07202c) },
      uShallow: { value: new THREE.Color(0x2c6668) },
      uSky: { value: new THREE.Color(0x9fc2d6) },
      uSkyTop: { value: new THREE.Color(0x376d97) },
      uFog: { value: new THREE.Color(0xa9c0cd) },
      uFogDensity: { value: 0.00005 },
      uCam: { value: new THREE.Vector3() },
      tNormal: { value: assets.waterNormal },
      tMask: { value: this.mask },
      uExtent: { value: MASK_EXTENT },
      uWind: { value: new THREE.Vector2(1, 0.3) },
      // xz centre, radius, strength
      uWave: { value: new THREE.Vector4(0, 0, -1, 0) },
    }

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        varying float vCrest;
        uniform float uTime;
        uniform vec4 uWave;
        uniform sampler2D tMask;
        uniform float uExtent;
        uniform vec3 uCam;
        ${GLSL_NOISE}
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vec2 w = wp.xz;
          float phaseWarp = (vnoise(w * 0.0009 + 12.0) - 0.5) * 2.0;
          float phase = dot(w, normalize(vec2(0.92, 0.39))) * 0.00806 + uTime * 0.42 + phaseWarp;
          float secondary = dot(w, normalize(vec2(0.62, -0.78))) * 0.0131 + uTime * 0.61 - phaseWarp * 0.7;
          float crest = pow(max(0.0, sin(phase)), 4.0);
          float swell = sin(phase) * 4.2 + sin(secondary) * 2.3 + crest * 3.8;
          float depth = texture2D(tMask, clamp(w / (uExtent * 2.0) + 0.5, 0.002, 0.998)).r * 650.0;
          float shoreFade = smoothstep(0.0, 90.0, depth);
          float detailFade = 1.0 - smoothstep(9000.0, 26000.0, length(w - uCam.xz));
          // Waves flatten at land intersections rather than repeatedly
          // dropping below the terrain and opening dark shoreline gaps.
          wp.y += 0.4 + swell * shoreFade * detailFade;
          vWorld = wp.xyz;
          vCrest = crest * shoreFade * detailFade;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vWorld;
        varying float vCrest;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uSky;
        uniform vec3 uSkyTop;
        uniform vec3 uFog;
        uniform float uFogDensity;
        uniform vec3 uCam;
        uniform sampler2D tNormal;
        uniform sampler2D tMask;
        uniform float uExtent;
        uniform vec2 uWind;
        uniform vec4 uWave;
        ${GLSL_NOISE}

        // Gradient of a directional swell: A * k * cos(k·p - wt) * dir.
        vec2 swell(vec2 p, vec2 dir, float len, float amp, float speed, float t) {
          float k = 6.2831853 / len;
          float ph = dot(dir, p) * k + t * speed;
          return dir * (amp * k * cos(ph));
        }

        void main() {
          vec2 w = vWorld.xz;
          float camDist = length(uCam - vWorld);

          // ---- large-scale swell normals -----------------------------
          // Domain warp breaks up the regular sine grid at kilometre scale.
          vec2 warp = vec2(vfbm(w * 0.00023 + 7.0), vfbm(w * 0.00023 + 47.3)) - 0.48;
          vec2 fineWarp = vec2(vnoise(w * 0.0011 + 93.0), vnoise(w * 0.0011 + 17.0)) - 0.5;
          vec2 p = w + warp * 2200.0 + fineWarp * 260.0;
          vec2 g = vec2(0.0);
          float swellA = 0.5 + vnoise(w * 0.00037 + 12.0);
          float swellB = 0.5 + vnoise(w * 0.00053 + 67.0);
          g += swell(p, normalize(vec2(0.92, 0.39)), 780.0, 2.4 * swellA, 0.42, uTime);
          g += swell(p + fineWarp * 240.0, normalize(vec2(0.62, -0.78)), 410.0, 1.2 * swellB, 0.61, uTime);
          g += swell(p, normalize(vec2(0.15, 0.99)), 220.0, 0.55 * swellA, 0.83, uTime);
          g += swell(p + warp * 130.0, normalize(vec2(-0.71, 0.70)), 105.0, 0.26 * swellB, 1.18, uTime);
          g += swell(p, normalize(vec2(0.98, -0.18)), 47.0, 0.10, 1.65, uTime);
          // Irregular wind-driven surface gradients interrupt the remaining
          // evenly spaced bands without stamping another repeating texture.
          float windField = vnoise(w * 0.0018 + uTime * 0.018);
          vec2 windGradient = vec2(
            vnoise(w * 0.0018 + vec2(0.13, 0.0) + uTime * 0.018) - windField,
            vnoise(w * 0.0018 + vec2(0.0, 0.13) + uTime * 0.018) - windField
          );
          g += windGradient * 0.1;

          // ---- close-up ripples from the normal map -------------------
          float detailFade = smoothstep(22000.0, 1800.0, camDist);
          vec3 n1 = texture2D(tNormal, p * 0.0011 + uTime * 0.004 * uWind).xyz * 2.0 - 1.0;
          vec3 n2 = texture2D(tNormal, mat2(0.86, -0.51, 0.51, 0.86) * p * 0.0028 - uTime * 0.006 * uWind.yx).xyz * 2.0 - 1.0;
          vec3 n3 = texture2D(tNormal, mat2(0.42, 0.91, -0.91, 0.42) * p * 0.0075 + uTime * 0.011).xyz * 2.0 - 1.0;

          vec2 ripple =
            n1.xy * 0.55 +
            n2.xy * 0.30 +
            n3.xy * 0.12;
          g += ripple * detailFade * 0.16;

          // ---- tsunami ring ------------------------------------------
          float waveFoam = 0.0;
          if (uWave.w > 0.001) {
            float d = length(w - uWave.xy);
            float width = 100.0 + uWave.z * 0.025;
            float ringArg = (d - uWave.z) / width;
            float ring = exp(-ringArg * ringArg);
            float front = smoothstep(uWave.z + width * 0.2, uWave.z - width * 0.6, d);
            g += normalize(w - uWave.xy + 0.001) * ring * uWave.w * 0.8;
            // A leading crest, then a dark trough behind it.
            float brokenCrest = smoothstep(0.23, 0.7, vfbm(w * 0.004 + uTime * 0.025));
            waveFoam = ring * uWave.w * (0.3 + 0.7 * front) * (0.2 + 0.8 * brokenCrest);
          }

          vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
          vec3 geometryNormal = normalize(cross(dFdy(vWorld), dFdx(vWorld)));
          if (geometryNormal.y < 0.0) geometryNormal = -geometryNormal;
          N = normalize(mix(N, geometryNormal, 0.55 * (1.0 - smoothstep(2500.0, 16000.0, camDist))));
          vec3 V = normalize(uCam - vWorld);
          float ndv = clamp(dot(N, V), 0.0, 1.0);
          float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

          // ---- depth and body colour ---------------------------------
          vec2 muv = clamp(w / (uExtent * 2.0) + 0.5, 0.002, 0.998);
          vec4 m = texture2D(tMask, muv);
          float depth = m.r * 650.0;
          float shallow = smoothstep(420.0, 1.0, depth);

          vec3 body = mix(uDeep, uShallow, shallow * 0.9);
          // Subsurface lift where the sun grazes a thin crest.
          float crest = clamp(g.x * uSunDir.x + g.y * uSunDir.z, 0.0, 1.0);
          body += uShallow * crest * 0.16;

          // ---- sky reflection ----------------------------------------
          vec3 R = reflect(-V, N);
          float up = clamp(R.y, 0.0, 1.0);
          vec3 skyRefl = mix(uSky, uSkyTop, pow(up, 0.65));
          // Sun disc / broad glint.
          float sunDot = max(dot(R, uSunDir), 0.0);
          float glint = pow(sunDot, 720.0) * 5.2 + pow(sunDot, 42.0) * 0.22;

          vec3 col = mix(body, skyRefl, fres * 0.92);
          col += uSunColor * glint;

          // ---- foam ---------------------------------------------------
          // Foam patches are hundreds of metres across; sampling the noise
          // at 20 m turns the shore into a field of white pixels.
          float fnoise = vfbm(w * 0.0035 + uTime * 0.012);
          float fnoise2 = vfbm(w * 0.014 - uTime * 0.02 + 31.0);
          // shore break
          float shore = smoothstep(30.0, 1.0, depth) * smoothstep(0.42, 0.72, fnoise);
          shore *= 0.6 + 0.4 * sin(uTime * 0.9 + depth * 0.55);
          // Surf lines: thin bright crests that march up the beach.
          float surf = smoothstep(0.72, 0.94, vnoise(vec2(depth * 0.045 - uTime * 0.09, dot(w, vec2(0.02, 0.013)))));
          shore = max(shore, surf * smoothstep(65.0, 4.0, depth) * 0.45);
          // whitecaps on the steepest crests
          float caps = smoothstep(0.55, 0.95, length(g) * 1.9) * smoothstep(0.45, 0.82, fnoise2);
          float crestFoam = smoothstep(0.76, 0.97, vCrest) * smoothstep(0.58, 0.8, fnoise2);
          float foam = clamp(shore * 0.5 + caps * 0.35 + waveFoam * 0.75 + crestFoam * 0.45, 0.0, 1.0);
          foam *= smoothstep(26000.0, 3500.0, camDist) * 0.92 + 0.08;
          col = mix(col, vec3(0.90, 0.94, 0.96), foam * 0.9);

          // ---- fog ----------------------------------------------------
          float fog = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
          col = mix(col, uFog, clamp(fog, 0.0, 1.0));

          // Let the terrain show through the shallows instead of an opaque,
          // hard-edged strip. Keep a minimum opacity so coarse depth samples
          // never open black gaps at the intersection.
          float opacity = mix(0.65, 1.0, smoothstep(0.0, 25.0, depth));
          gl_FragColor = vec4(col, opacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    })

    const geo = createOceanGeometry()
    this.mesh = new THREE.Mesh(geo, material)
    this.tsunami = new Tsunami(this.uniforms, assets)
    this.mesh.add(this.tsunami.group)
    this.mesh.position.y = 0
    this.mesh.receiveShadow = false
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 1
  }

  setEnvironment(env: EnvironmentDef, rebuildMask = true) {
    this.mesh.visible = env.water
    this.mesh.position.y = env.seaLevel
    this.uniforms.uFog.value.set(env.fogColor)
    this.uniforms.uFogDensity.value = env.fogDensity

    if (env.id === 'coast') {
      ;(this.uniforms.uDeep.value as THREE.Color).set(0x0d2b30)
      ;(this.uniforms.uShallow.value as THREE.Color).set(0x2f7370)
      ;(this.uniforms.uSky.value as THREE.Color).set(0x86a9b8)
      ;(this.uniforms.uSkyTop.value as THREE.Color).set(0x2f6388)
    } else {
      ;(this.uniforms.uDeep.value as THREE.Color).set(0x061c29)
      ;(this.uniforms.uShallow.value as THREE.Color).set(0x1f5c68)
      ;(this.uniforms.uSky.value as THREE.Color).set(0x9cc2d8)
      ;(this.uniforms.uSkyTop.value as THREE.Color).set(0x2c5f8a)
    }

    if (env.water) {
      if (rebuildMask) this.buildMask(env)
    } else this.uniforms.uWave.value.set(0, 0, -1, 0)
  }

  buildMask(env: EnvironmentDef) {
    const data = this.mask.image.data as Uint8Array
    const step = (MASK_EXTENT * 2) / (MASK_N - 1)
    for (let y = 0; y < MASK_N; y++) {
      const wz = -MASK_EXTENT + y * step
      for (let x = 0; x < MASK_N; x++) {
        const wx = -MASK_EXTENT + x * step
        let h = env.seaLevel - 800
        if (Math.abs(wx) < 28000 && Math.abs(wz) < 28000) {
          // Match the rendered terrain, not the differently sampled analytic
          // surface; otherwise foam and wave damping are displaced from shore.
          h = this.terrain.renderedHeight(wx, wz)
        }
        const depth = clamp((env.seaLevel - h) / 650, 0, 1)
        const i = (y * MASK_N + x) * 4
        data[i] = Math.round(depth * 255)
        data[i + 1] = clamp((h - env.seaLevel) / 2000, 0, 1) * 255
        data[i + 2] = 0
        data[i + 3] = 255
      }
    }
    this.mask.needsUpdate = true
  }

  /** Expanding tsunami front. radius < 0 clears it. */
  setWave(cx: number, cz: number, radius: number, strength: number) {
    ;(this.uniforms.uWave.value as THREE.Vector4).set(cx, cz, radius, strength)
    this.tsunami.setVisible(radius >= 0 && strength > 0.001)
  }

  update(time: number, sunDir: THREE.Vector3, sunColor: THREE.Color, camera: THREE.Camera) {
    this.uniforms.uTime.value = time
    this.uniforms.uSunDir.value.copy(sunDir)
    this.uniforms.uSunColor.value.copy(sunColor)
    this.uniforms.uCam.value.copy(camera.position)
    this.mesh.position.x = camera.position.x
    this.mesh.position.z = camera.position.z
    this.tsunami.group.position.set(-camera.position.x, 0, -camera.position.z)
  }

  dispose() {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.mask.dispose()
    this.tsunami.dispose()
  }
}
