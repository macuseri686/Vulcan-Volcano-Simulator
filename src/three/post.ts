import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { GLSL_NOISE } from '../lib/noise'
import { AtmospherePass } from './atmosphere'
import { RainGlass, RAIN_GLASS_GLSL } from './rainGlass'

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGrain: { value: 0.02 },
    uVignette: { value: 0.42 },
    uHeat: { value: 0 },
    uVentUV: { value: new THREE.Vector2(0.5, 0.45) },
    uFlash: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uHeat;
    uniform vec2 uVentUV;
    uniform float uFlash;
    uniform vec2 uResolution;
    ${GLSL_NOISE}
    ${RAIN_GLASS_GLSL}

    void main() {
      vec2 uv = vUv;

      // Heat haze is a thin, rising column of air over the vent, not a
      // screen-wide lens wobble. The mask is an upright ellipse that fades
      // with height, and the displacement is almost entirely vertical.
      vec2 hq = (uv - uVentUV - vec2(0.0, 0.075)) * vec2(1.0, 1.9);
      float haze = smoothstep(0.26, 0.0, length(hq)) * uHeat;
      float rise = smoothstep(0.0, 0.16, uv.y - uVentUV.y);
      float n1 = vnoise(vec2(uv.x * 64.0, uv.y * 13.0 - uTime * 1.35));
      float n2 = vnoise(vec2(uv.x * 29.0 + 17.0, uv.y * 7.0 - uTime * 0.8));
      uv.y += ((n1 - 0.5) * 0.0016 + (n2 - 0.5) * 0.0011) * haze * rise;
      uv.x += (vnoise(vec2(uv.y * 21.0 - uTime * 0.9, uv.x * 13.0)) - 0.5) * 0.00045 * haze * rise;

      vec2 dir = uv - 0.5;
      float ca = 0.0011 * smoothstep(0.1, 0.75, length(dir));
      vec3 col;
      col.r = texture2D(tDiffuse, uv + dir * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - dir * ca).b;

      col += vec3(0.62, 0.7, 0.86) * uFlash * 0.32;
      col = rainGlass(col, vUv);

      float grain = vhash(uv * uResolution + fract(uTime) * 431.0) - 0.5;
      col += grain * uGrain;

      float vig = smoothstep(0.42, 0.98, length(dir) * 1.45);
      // Rain condensation replaces the dark vignette; snow frost keeps it.
      col *= 1.0 - vig * uVignette * (1.0 - uGlassWet);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
}

export class PostFX {
  composer: EffectComposer
  bloom: UnrealBloomPass
  smaa: SMAAPass
  grade: ShaderPass
  atmosphere: AtmospherePass
  enabled = true
  readonly rainGlass = new RainGlass()

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    private camera: THREE.Camera,
  ) {
    const target = new THREE.WebGLRenderTarget(1280, 720, {
      type: THREE.HalfFloatType, depthBuffer: true,
      depthTexture: new THREE.DepthTexture(1280, 720, THREE.UnsignedIntType),
    })
    this.composer = new EffectComposer(renderer, target)
    this.composer.addPass(new RenderPass(scene, camera))
    this.atmosphere = new AtmospherePass()
    this.composer.addPass(this.atmosphere)

    // UnrealBloomPass multiplies strength by 3 internally, so keep this small:
    // only lava, the sun disc and lightning should bleed.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.24, 0.45, 1.3)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    this.smaa = new SMAAPass()
    this.composer.addPass(this.smaa)

    this.grade = new ShaderPass(GradeShader)
    Object.assign(this.grade.uniforms, this.rainGlass.uniforms)
    this.composer.addPass(this.grade)
  }

  setSize(w: number, h: number) {
    this.composer.setSize(w, h)
    this.rainGlass.setSize(this.renderer.domElement.clientWidth || w, this.renderer.domElement.clientHeight || h)
    const dpr = this.renderer.getPixelRatio()
    this.atmosphere.uniforms.uResolution.value.set(w * dpr, h * dpr)
    ;(this.grade.uniforms.uResolution.value as THREE.Vector2).set(
      Math.max(1, w * dpr),
      Math.max(1, h * dpr),
    )
  }

  setPixelRatio(dpr: number) {
    this.composer.setPixelRatio(dpr)
  }

  setTime(t: number) {
    this.grade.uniforms.uTime.value = t
    this.atmosphere.uniforms.uTime.value = t
  }

  setHeat(v: number, ventUV: THREE.Vector2) {
    this.grade.uniforms.uHeat.value = v
    ;(this.grade.uniforms.uVentUV.value as THREE.Vector2).copy(ventUV)
  }

  setFlash(v: number) {
    this.grade.uniforms.uFlash.value = v
  }

  render(dt: number) {
    this.rainGlass.update(dt)
    // Include the final camera translation (including blast shake) in the
    // inverse depth reconstruction used by both air and water scattering.
    this.camera.updateMatrixWorld()
    const u = this.atmosphere.uniforms
    u.tDepth.value = this.composer.readBuffer.depthTexture
    u.uInverseProjection.value.copy(this.camera.projectionMatrixInverse)
    u.uCameraWorld.value.copy(this.camera.matrixWorld)
    u.uCamera.value.copy(this.camera.position)
    this.composer.render(dt)
  }

  setQuality(q: 'cinematic' | 'high' | 'balanced') {
    this.smaa.enabled = q !== 'balanced'
    this.bloom.enabled = true
    this.bloom.strength = q === 'balanced' ? 0.18 : q === 'high' ? 0.21 : 0.24
    this.atmosphere.uniforms.uSteps.value = q === 'balanced' ? 6 : q === 'high' ? 10 : 16
  }

  dispose() {
    this.rainGlass.dispose()
    for (const pass of this.composer.passes) pass.dispose()
    this.composer.dispose()
  }
}
