import * as THREE from 'three'

/** Share one irradiance uniform across non-emissive custom particle shaders.
 * Standard materials already receive the scene's sun, moon, probe and lights. */
export function linkDaylight(object: THREE.Object3D, uniform: THREE.IUniform<number>) {
  object.traverse(child => {
    const material = (child as THREE.Mesh).material
    for (const mat of Array.isArray(material) ? material : material ? [material] : []) {
      if (!(mat instanceof THREE.ShaderMaterial) || mat.uniforms.uSceneDaylight || mat.uniforms.uSmokeDaylight) continue
      if (!mat.fragmentShader.includes('#include <tonemapping_fragment>')) continue
      mat.uniforms.uSceneDaylight = uniform
      mat.fragmentShader = 'uniform float uSceneDaylight;\n' + mat.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        'gl_FragColor.rgb *= uSceneDaylight;\n#include <tonemapping_fragment>',
      )
      mat.needsUpdate = true
    }
  })
}
