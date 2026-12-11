import * as THREE from 'three'

export interface SmokeLightSource {
  position: THREE.Vector3
  radius: number
  power: number
}

export function smokeLightFalloff(distance: number, radius: number) {
  const r = Math.max(1, radius)
  return Math.max(0, 1 - distance / r) ** 2 / (1 + (distance / (r * .2)) ** 2)
}

const declarations = `
  uniform float uSmokeDaylight, uSmokeFlash;
  uniform int uSmokeLightCount;
  uniform vec4 uSmokeLights[8];
  uniform vec3 uSmokeColors[8];
  varying vec3 vSmokeWorld;
  vec3 smokeIllumination(vec3 world) {
    vec3 glow = vec3(.8,1.1,1.8)*uSmokeFlash;
    for (int i=0;i<8;i++) {
      if(i>=uSmokeLightCount)break;
      float radius=max(1.,uSmokeLights[i].w);
      float distanceToLight=length(world-uSmokeLights[i].xyz);
      float attenuation=pow(max(0.,1.-distanceToLight/radius),2.) /
        (1.+pow(distanceToLight/(radius*.2),2.));
      glow+=uSmokeColors[i]*attenuation;
    }
    return glow;
  }
`

/** A shared, bounded local-light field for the custom smoke shaders.
 * Thermal radiance is independent of daylight, so night never erases it. */
export class SmokeLighting {
  readonly uniforms = {
    uSmokeDaylight: { value: 1 }, uSmokeFlash: { value: 0 },
    uSmokeLightCount: { value: 0 },
    uSmokeLights: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
    uSmokeColors: { value: Array.from({ length: 8 }, () => new THREE.Color()) },
    uSmokeViewToWorld: { value: new THREE.Matrix4() },
  }

  begin(camera: THREE.Camera, daylight: number, flash: number) {
    this.uniforms.uSmokeViewToWorld.value.copy(camera.matrixWorld)
    this.uniforms.uSmokeDaylight.value = daylight
    this.uniforms.uSmokeFlash.value = flash
    this.uniforms.uSmokeLightCount.value = 0
  }

  add(source: SmokeLightSource, color?: THREE.Color) {
    const u = this.uniforms, i = u.uSmokeLightCount.value
    if (i >= 8 || source.power <= .001) return
    u.uSmokeLights.value[i].set(source.position.x, source.position.y, source.position.z, Math.max(150, source.radius * 4))
    u.uSmokeColors.value[i].copy(color ?? new THREE.Color(1, .24, .035)).multiplyScalar(source.power * 8)
    u.uSmokeLightCount.value++
  }

  attach(object: THREE.Object3D) {
    object.traverse(child => {
      const material = (child as THREE.Mesh).material
      for (const mat of Array.isArray(material) ? material : material ? [material] : []) {
        if (!(mat instanceof THREE.ShaderMaterial) || mat.uniforms.uSmokeDaylight) continue
        if (!mat.vertexShader.includes('#include <fog_vertex>')) continue
        if (!mat.fragmentShader.includes('#include <tonemapping_fragment>')) continue
        Object.assign(mat.uniforms, this.uniforms)
        mat.vertexShader = 'uniform mat4 uSmokeViewToWorld;\nvarying vec3 vSmokeWorld;\n' +
          mat.vertexShader.replace('#include <fog_vertex>', `
            #include <fog_vertex>
            vSmokeWorld=(uSmokeViewToWorld*mvPosition).xyz;
          `)
        if (mat.fragmentShader.includes('vec3 illumination =')) {
          mat.fragmentShader = mat.fragmentShader.replace('float opacity = 0.0;',
            'float opacity = 0.0;\nvec3 localGlow=smokeIllumination(vSmokeWorld);')
          mat.fragmentShader = mat.fragmentShader.replace(
            'vec3 illumination = vec3(0.26, 0.30, 0.36) + sunlight * light * 1.65;',
            `vec3 illumination = (vec3(0.26,0.30,0.36)+sunlight*light*1.65)*uSmokeDaylight
              + localGlow*exp(-nearBlocker*.55);`,
          )
        } else {
          mat.fragmentShader = mat.fragmentShader.replace('#include <tonemapping_fragment>',
            `gl_FragColor.rgb *= vec3(uSmokeDaylight)+smokeIllumination(vSmokeWorld);
            #include <tonemapping_fragment>`)
        }
        mat.fragmentShader = declarations + mat.fragmentShader
        mat.needsUpdate = true
      }
    })
  }
}
