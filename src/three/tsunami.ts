import * as THREE from 'three'
import type { AssetLibrary } from './textures'
import { mulberry32 } from '../lib/noise'
import { OCEAN_WAVES_GLSL } from './oceanWaves'
import { TSUNAMI_PROFILE } from '../sim/tsunamiProfile'

/** Spray only where the shared ocean tsunami actually breaks in shallows.
 * There is no separate opaque annular wave mesh or deep-water smoke ring.
 */
export class Tsunami {
  readonly group = new THREE.Group()
  private readonly spray: THREE.Points

  constructor(uniforms: Record<string, THREE.IUniform>, assets: AssetLibrary) {
    const count = 1000, random = mulberry32(7041)
    const seeds = new Float32Array(count * 2)
    for (let i = 0; i < seeds.length; i++) seeds[i] = random()
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3),3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds,2))
    uniforms.tPuff = { value: assets.puff }
    const material = new THREE.ShaderMaterial({
      uniforms,
      transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec2 aSeed;
        uniform vec4 uWave;
        uniform float uTime,uExtent,uMaskTexel;
        uniform sampler2D tMask;
        varying float vAlpha;
        varying vec3 vWorld;
        ${OCEAN_WAVES_GLSL}
        void main() {
          float angle = aSeed.x*6.283185307;
          float age = fract(uTime*0.65+aSeed.y);
           float width = ${TSUNAMI_PROFILE.width.toFixed(1)}+uWave.z*${TSUNAMI_PROFILE.spread.toFixed(3)};
          float radius = uWave.z + (aSeed.y-0.5)*width*0.55;
          vec2 w = uWave.xy+vec2(cos(angle),sin(angle))*radius;
          vec2 maskUV=(w/(uExtent*2.0)+0.5)*(1.0-uMaskTexel)+uMaskTexel*0.5;
          float depth = texture2D(tMask,clamp(maskUV,uMaskTexel*0.5,1.0-uMaskTexel*0.5)).r;
          vec3 wave = tsunamiWave(w,max(0.0,depth),uWave);
          float breaking = smoothstep(0.2,0.55,max(0.0,wave.z)/max(1.0,depth)) *
            (1.0-smoothstep(18.0,45.0,depth))*smoothstep(0.5,2.0,depth);
          vec3 p = vec3(w.x,max(0.0,wave.z)+age*(6.0+uWave.w*5.0),w.y);
          vWorld = (modelMatrix*vec4(p,1.0)).xyz;
          vec4 mv = viewMatrix*vec4(vWorld,1.0);
          gl_Position = projectionMatrix*mv;
          gl_PointSize = clamp((5.0+age*9.0)*1100.0/max(1.0,-mv.z),1.0,32.0);
          vAlpha = sin(age*3.14159265)*breaking*0.28;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tPuff;
        uniform vec3 uCam,uFog;
        uniform float uFogDensity,uDaylight;
        varying float vAlpha;
        varying vec3 vWorld;
        void main() {
          float alpha=texture2D(tPuff,gl_PointCoord).a*vAlpha;
          if(alpha<0.003) discard;
          float range=length(uCam-vWorld);
          float fog=1.0-exp(-range*range*uFogDensity*uFogDensity);
          vec3 color=mix(vec3(0.8,0.88,0.91)*(0.025+uDaylight*0.975),uFog,fog);
          gl_FragColor=vec4(color,alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    this.spray = new THREE.Points(geometry,material)
    this.spray.frustumCulled = false
    this.spray.renderOrder = 4
    this.group.add(this.spray)
    this.group.visible = false
  }

  setVisible(visible: boolean) { this.group.visible = visible }
  dispose() { this.spray.geometry.dispose(); (this.spray.material as THREE.Material).dispose() }
}
