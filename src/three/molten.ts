import * as THREE from 'three'
import { GLSL_NOISE } from '../lib/noise'

/** Rough molten clots, with incandescent fractures rather than uniform orange ellipsoids. */
export function moltenMaterial() {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.88, metalness: 0, vertexColors: true,
    emissive: 0xffffff, emissiveIntensity: 1,
  })
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClot = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vClot;\n${GLSL_NOISE}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float skin = vfbm(vClot.xy * 5.1 + vClot.z * 2.3);
        float fracture = 1.0 - smoothstep(0.015, 0.08, abs(skin - 0.47));
        float melt = smoothstep(0.44, 0.65, skin) * 0.55 + fracture;
        totalEmissiveRadiance = diffuseColor.rgb * (0.35 + melt * 5.0);
        diffuseColor.rgb *= 0.10 + skin * 0.22;
      `)
  }
  return material
}
