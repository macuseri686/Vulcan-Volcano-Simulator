import * as THREE from 'three'
import { fbm2, smoothstep, GLSL_NOISE, GLSL_LAND_NOISE } from '../lib/noise'
import type { Terrain } from './terrain'
import type { AssetLibrary } from './textures'
import { ROCK_FRAME_GLSL } from './rockMapping'
import { updateIndexedNormals } from './updateNormals'

/** Bounded WebGL alternative to hardware tessellation. Actual displaced
 * triangles, concentrated around a ground-level camera, not a parallax map.
 * The surveyed terrain remains authoritative for routing/physics. */
export function groundRelief(x: number, z: number) {
  const blocks = fbm2(x * 1.3, z * 1.3, 2)
  const ropes = Math.sin(x * 6 + Math.sin(z * 2) * 2) * .5 + .5
  return .03 + Math.max(0, blocks - .3) ** 2 * 1.6 + ropes * .07
}

export class GroundDetail {
  mesh: THREE.Mesh
  private center = new THREE.Vector2(Infinity, Infinity)
  private timer = 0
  private version = -1
  private lastAltitude = Infinity
  private radius = 120
  private readonly rings = 64
  private readonly segments = 96
  private pending?: Generator<void>

  constructor(private terrain: Terrain, assets: AssetLibrary) {
    const count = (this.rings + 1) * this.segments
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
    geometry.setAttribute('aExposure', new THREE.BufferAttribute(new Float32Array(count), 1))
    const indices: number[] = []
    for (let r = 0; r < this.rings; r++) for (let j = 0; j < this.segments; j++) {
      const a = r * this.segments + j, b = r * this.segments + (j + 1) % this.segments
      indices.push(a, b, a + this.segments, b, b + this.segments, a + this.segments)
    }
    geometry.setIndex(indices)
    const material = new THREE.MeshStandardMaterial({
      map: assets.textures.lava.albedo, normalMap: assets.textures.lava.normal,
      color: 0x65615c, roughness: .97, metalness: 0,
    })
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
    for (const mat of [material, depth]) {
      mat.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float aExposure; varying float vExposure;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvExposure = aExposure;')
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vExposure;')
          .replace('#include <alphatest_fragment>', `
            #include <alphatest_fragment>
            float threshold = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898,78.233))) * 43758.5453);
            if (vExposure < threshold) discard;
          `)
      }
    }
    const compileExposure = material.onBeforeCompile
    material.onBeforeCompile = (shader, renderer) => {
      compileExposure.call(material,shader,renderer)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>','#include <common>\nvarying vec3 vReliefPos; varying vec3 vReliefNormal;')
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvReliefPos=position;vReliefNormal=normal;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>',`#include <common>
          varying vec3 vReliefPos; varying vec3 vReliefNormal;
          ${GLSL_NOISE}
          ${GLSL_LAND_NOISE}
          ${ROCK_FRAME_GLSL}`)
        .replace('#include <map_fragment>',`
          vec3 reliefWeights=pow(max(abs(normalize(vReliefNormal))-.5,vec3(0.0)),vec3(2.0));
          reliefWeights/=max(1e-5,dot(reliefWeights,vec3(1.0)));
          diffuseColor.rgb*=terrainPhoto(map,vReliefPos,8.0,reliefWeights);`)
        .replace('#include <normal_fragment_maps>',`
          vec3 reliefN=terrainPhotoNormal(normalMap,vReliefPos,8.0,reliefWeights,
            normalize(vReliefNormal),vec2(.6));
          normal=normalize(mat3(viewMatrix)*reliefN);`)
    }
    this.mesh = new THREE.Mesh(geometry, material)
    this.mesh.customDepthMaterial = depth
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.visible = false
  }

  update(dt: number, camera: THREE.Camera, enabled: boolean, budgetMs = Infinity) {
    this.timer += dt
    const y = this.terrain.renderedHeight(camera.position.x, camera.position.z)
    const altitude = camera.position.y - y
    if (!enabled || altitude >= 220 || altitude <= .2) {
      this.mesh.visible=false
      this.pending=undefined
      this.version=-1
      return false
    }
    const x = Math.round(camera.position.x / 4) * 4, z = Math.round(camera.position.z / 4) * 4
    const version = this.terrain.geometry.getAttribute('position').version
    const moved = (this.center.x - x) ** 2 + (this.center.y - z) ** 2 >= 16
    if (!this.pending) {
      if (this.timer < .25 || (!moved && version === this.version && Math.abs(altitude - this.lastAltitude) < 5)) return false
      this.pending=this.rebuild(x,z,y,altitude,version)
    }
    const deadline=performance.now()+budgetMs
    do {
      if (this.pending.next().done) {
        this.pending=undefined
        this.mesh.visible=true
        return true
      }
    } while (performance.now()<deadline)
    return false
  }

  // Keep drawing the previous GPU patch until all new rings are ready.
  private *rebuild(x:number,z:number,y:number,altitude:number,version:number) {
    this.timer = 0
    this.center.set(x, z)
    this.version = version
    this.lastAltitude = altitude
    const curvature = Math.abs(this.terrain.renderedHeight(x + 10, z) + this.terrain.renderedHeight(x - 10, z) - 2 * y)
    this.radius = Math.max(64, Math.min(180, 80 + altitude * .4 - curvature * 3))
    const geometry = this.mesh.geometry
    const pos = geometry.getAttribute('position'), uv = geometry.getAttribute('uv'), exposure = geometry.getAttribute('aExposure')
    for (let r = 0; r <= this.rings; r++) {
      const f = r / this.rings
      const radius = this.radius * f ** 2
      for (let j = 0; j < this.segments; j++) {
        const i = r * this.segments + j, angle = j / this.segments * Math.PI * 2
        const wx = x + Math.cos(angle) * radius, wz = z + Math.sin(angle) * radius
        const base = this.terrain.renderedHeight(wx, wz)
        const cover = this.terrain.forestSurfaceAt(wx, wz)
        const bare = (1 - smoothstep(.05, .3, cover.vegetation)) * (1 - smoothstep(.03, .2, cover.snow))
        const edge = 1 - smoothstep(.7, 1, f)
        pos.setXYZ(i, wx, base + groundRelief(wx, wz) * edge * bare, wz)
        uv.setXY(i, wx * .12, wz * .12)
        exposure.setX(i, edge * bare)
      }
      if (r%3===2) yield
    }
    pos.needsUpdate = uv.needsUpdate = exposure.needsUpdate = true
    updateIndexedNormals(geometry)
    geometry.computeBoundingSphere()
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.mesh.customDepthMaterial?.dispose()
  }
}
