import * as THREE from 'three'
import { mulberry32 } from '../lib/noise'

/** Tileable scalar noise, filtered in three dimensions by the GPU. */
export function makeSmokeNoise(size = 64) {
  const random = mulberry32(1947)
  const data = Uint8Array.from({ length: size ** 3 }, () => Math.floor(random() * 256))
  const texture = new THREE.Data3DTexture(data, size, size, size)
  texture.format = THREE.RedFormat
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

export const smokeVolumeVertex = /* glsl */ `
  #include <fog_pars_vertex>
  attribute vec3 aCenter;
  attribute float aSize;
  attribute float aDensity;
  attribute float aAge;
  attribute float aRotation;
  attribute float aSeed;
  varying vec2 vUv;
  varying float vDensity;
  varying float vAge;
  varying float vRotation;
  varying float vSeed;
  void main() {
    vUv = uv;
    vDensity = aDensity;
    vAge = aAge;
    vRotation = aRotation;
    vSeed = aSeed;
    vec4 view = modelViewMatrix * vec4(aCenter, 1.0);
    // World-sized quads avoid the driver's tiny maximum point-sprite size.
    view.xy += position.xy * aSize;
    vec4 mvPosition = view;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

export const smokeVolumeFragment = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  #include <fog_pars_fragment>
  uniform sampler3D tNoise;
  uniform float uTime;
  uniform float uSteam;
  uniform float uDark;
  uniform float uSteps;
  uniform vec3 uSunColor;
  uniform vec3 uSunView;
  varying vec2 vUv;
  varying float vDensity;
  varying float vAge;
  varying float vRotation;
  varying float vSeed;

  float density(vec3 p, vec3 offset) {
    float coarse = texture(tNoise, p * 0.046 + offset).r;
    float fine = texture(tNoise, p * 0.143 + offset * 1.71).r;
    // A ragged, multi-lobed volume, not a sphere with a noise decal.
    float hull = 1.0 - length(p) + (coarse - 0.48) * 0.70 + (fine - 0.5) * 0.26;
    return smoothstep(-0.04, 0.30, hull) * (0.45 + coarse * 0.65 + fine * 0.35);
  }
  void main() {
    if (vDensity < 0.005) discard;
    vec2 q = vUv * 2.0 - 1.0;
    if (dot(q, q) > 1.0) discard;
    float cs = cos(vRotation), sn = sin(vRotation);
    mat2 turn = mat2(cs, -sn, sn, cs);
    q = turn * q;
    vec3 sun = normalize(vec3(turn * uSunView.xy, uSunView.z));
    vec3 offset = vec3(vSeed * 7.13, vSeed * 11.71, vSeed * 3.37 + uTime * 0.006);
    float span = sqrt(max(0.0, 1.0 - dot(q, q))) * 1.14;
    float stride = span * 2.0 / uSteps;
    vec3 ash = mix(vec3(0.31, 0.335, 0.36), vec3(0.20, 0.215, 0.235), uDark);
    ash = mix(ash, vec3(0.60, 0.63, 0.67), uSteam * 0.65);
    ash *= 0.92 + vSeed * 0.16;
    vec3 radiance = vec3(0.0);
    float opacity = 0.0;
    for (int i = 0; i < 8; i++) {
      if (float(i) >= uSteps || opacity > 0.985) break;
      vec3 p = vec3(q, span - (float(i) + 0.5) * stride);
      float d = density(p, offset);
      if (d < 0.005) continue;
      // Sun attenuation through the parcel gives bright cauliflower edges
      // and dark pockets; integrating the view ray supplies real thickness.
      float nearBlocker = density(p + sun * 0.10, offset);
      float blocker = density(p + sun * 0.35, offset);
      float light = exp(-nearBlocker * 0.9 - blocker * 1.8) *
        (0.55 + 0.45 * max(0.0, dot(normalize(p + vec3(0.0, 0.0, 0.01)), sun)));
      vec3 sunlight = mix(vec3(1.0), uSunColor, 0.65);
      vec3 illumination = vec3(0.26, 0.30, 0.36) + sunlight * light * 1.65;
      float alpha = 1.0 - exp(-d * stride * vDensity * 2.8);
      radiance += (1.0 - opacity) * alpha * ash * illumination;
      opacity += (1.0 - opacity) * alpha;
    }
    if (opacity < 0.005) discard;
    gl_FragColor = vec4(radiance / max(opacity, 0.001), opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`
