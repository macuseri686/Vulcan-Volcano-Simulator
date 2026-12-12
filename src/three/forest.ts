import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { landCoverAt, hasLandCover } from '../sim/landcover'
import { FAR_TREE_SCALE, useFarForest } from '../sim/forestLod'
import { forestCoverChance, treeLineLimit } from '../sim/forestPlacement'
import { FOREST_GROUND_GLSL, forestCanGrow, MAX_TREE_SNOW, MIN_TREE_VEGETATION } from './forestGround'
import type { EnvironmentDef, Params, VolcanoType } from '../sim/data'
import type { Terrain } from './terrain'

type Part = { mesh: THREE.InstancedMesh; transform: THREE.Matrix4 }
type Model = { parts: Part[]; count: number }
type Stand = { x: number; y: number; z: number; angle: number; size: number; nx: number; ny: number; nz: number }
type ForestChunk = { mesh: THREE.InstancedMesh; farMesh: THREE.InstancedMesh }

/** Detailed models nearby; individually rooted tree impostors at landscape scale. */
export class Forest {
  readonly group = new THREE.Group()
  private models: Model[][] = []
  private env!: EnvironmentDef
  private type!: VolcanoType
  private params!: Params
  private lastX = Infinity
  private lastZ = Infinity
  private lastY = Infinity
  private readonly dummy = new THREE.Object3D()
  private readonly matrix = new THREE.Matrix4()
  private readonly ktx: KTX2Loader
  private readonly capacity = 5000
  private impostors: THREE.InstancedMesh[] = []
  private farImpostors: THREE.InstancedMesh[] = []
  private impostorTargets: THREE.WebGLRenderTarget[] = []
  private stands: Stand[][] = []
  private chunks: ForestChunk[] = []
  private nearProgress = 0
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null
  shadowVersion = 0

  constructor(private terrain: Terrain, private renderer: THREE.WebGLRenderer) {
    this.ktx = new KTX2Loader()
      .setTranscoderPath(`${import.meta.env.BASE_URL}assets/basis/`)
      .detectSupport(renderer)
  }

  async load() {
    const loader = new GLTFLoader().setKTX2Loader(this.ktx).setMeshoptDecoder(MeshoptDecoder)
    const names = ['norway-spruce', 'scots-pine', 'umbrella-acacia', 'sugar-maple']
    this.models = await Promise.all(names.map(async (name) =>
      Promise.all([1, 2].map(async (lod): Promise<Model> => {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/trees/${name}-${lod}.glb`)
        gltf.scene.updateMatrixWorld(true)
        const parts: Part[] = []
        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            if (material instanceof THREE.MeshStandardMaterial && /needles|leaves|foliage/i.test(material.name)) {
              material.color.multiplyScalar(1.35)
              material.emissive.set(0x24301b)
              material.emissiveIntensity = 0.35
            }
          }
          const mesh = new THREE.InstancedMesh(object.geometry, object.material, this.capacity)
          mesh.count = 0
          mesh.castShadow = true
          mesh.frustumCulled = false
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
          this.group.add(mesh)
          parts.push({ mesh, transform: object.matrixWorld.clone() })
        })
        return { parts, count: 0 }
      })),
    ))
    this.createImpostors()
  }

  private createImpostors() {
    const heights = [23, 24, 10, 21]
    const widths = [12, 15, 15, 18]
    const previousTarget = this.renderer.getRenderTarget()
    const clearColor = this.renderer.getClearColor(new THREE.Color())
    const clearAlpha = this.renderer.getClearAlpha()
    for (let species = 0; species < this.models.length; species++) {
      const height = heights[species], width = widths[species]
      const scene = new THREE.Scene()
      scene.add(new THREE.AmbientLight(0xffffff, 1.5))
      const sunlight = new THREE.DirectionalLight(0xffffff, 2.2)
      sunlight.position.set(20, 35, 25)
      scene.add(sunlight)
      // One tree per image and instance. Baking whole stands into a single
      // flat card left their uphill/downhill roots floating on slopes.
      for (const part of this.models[species][1].parts) {
        const mesh = new THREE.Mesh(part.mesh.geometry, part.mesh.material)
        mesh.matrixAutoUpdate = false
        mesh.matrix.copy(part.transform)
        scene.add(mesh)
      }
      const halfWidth = width * .75
      const camera = new THREE.OrthographicCamera(-halfWidth, halfWidth, height * 0.58, -height * 0.58, 0.1, 200)
      camera.position.set(0, height * 0.53, 70)
      camera.lookAt(0, height * 0.53, 0)
      const target = new THREE.WebGLRenderTarget(256, 256, { depthBuffer: true })
      target.texture.colorSpace = THREE.SRGBColorSpace
      this.renderer.setRenderTarget(target)
      this.renderer.setClearColor(0x000000, 0)
      this.renderer.clear()
      this.renderer.render(scene, camera)
      this.impostorTargets.push(target)

      const treeCards = (crossed: boolean) => {
        const cards: THREE.BufferGeometry[] = []
        for (let angle = 0; angle < (crossed ? 2 : 1); angle++) {
          const card = new THREE.PlaneGeometry(halfWidth * 2, height * 1.16)
          card.translate(0, height * 0.53, 0)
          card.rotateY(angle * Math.PI / 2)
          cards.push(card)
        }
        const geometry = mergeGeometries(cards)!
        for (const card of cards) card.dispose()
        return geometry
      }
      const geometry = treeCards(true)
      const material = new THREE.MeshStandardMaterial({
        map: target.texture, transparent: false, alphaTest: 0.25, side: THREE.DoubleSide,
        color: 0xffffff, roughness: 1, metalness: 0, envMapIntensity: 0.25,
      })
      material.color.setRGB(1.2, 1.2, 1.2)
      material.onBeforeCompile = (shader) => {
        shader.uniforms.tForestGround = { value: this.terrain.forestSurfaceTexture }
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
            attribute vec3 aGroundNormal;
            varying vec3 vTerrainNormal;
            varying vec3 vStandOrigin;
            ${FOREST_GROUND_GLSL}`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec3 root = (modelMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;
            vec4 ground = forestGroundAt(root.xz);
            float treeScale = length(instanceMatrix[1].xyz);
            #ifdef FOREST_BILLBOARD
              vec3 toCamera = cameraPosition - root;
              vec3 worldRight = normalize(vec3(toCamera.z,0.0,-toCamera.x));
              vec3 localRight = normalize(vec3(dot(instanceMatrix[0].xyz,worldRight),0.0,dot(instanceMatrix[2].xyz,worldRight)));
              transformed = localRight * position.x + vec3(0.0,position.y,0.0);
              // Compensate for sub-pixel tree cards at survey distance. The
              // scale starts at 1.0 at the near/far switch, so there is no
              // visible pop; it tops out before a tree can read as oversized.
              float standDistance = distance(cameraPosition, root);
              transformed *= 1.0 + smoothstep(${FAR_TREE_SCALE.start.toFixed(1)}, ${FAR_TREE_SCALE.end.toFixed(1)}, standDistance) * ${FAR_TREE_SCALE.gain.toFixed(2)};
            #endif
            if (ground.y < ${MIN_TREE_VEGETATION} || ground.z >= ${MAX_TREE_SNOW})
              transformed *= 0.0;
            transformed.y += ground.x / treeScale;
            vTerrainNormal = normalize(mat3(viewMatrix) * aGroundNormal);
            vStandOrigin = vec3(root.x,ground.x,root.z);`)
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainNormal;\nvarying vec3 vStandOrigin;')
          .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vTerrainNormal);')
          .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
            float threshold = fract(sin(dot(vStandOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);
            if (threshold > smoothstep(100.0, 200.0, distance(cameraPosition, vStandOrigin))) discard;`)
      }
      // Templates only supply geometry/material; chunks allocate their exact
      // instance counts, so there is no species-wide truncation or huge reserve.
      const mesh = new THREE.InstancedMesh(geometry, material, 1)
      mesh.count = 0
      mesh.receiveShadow = true
      this.impostors.push(mesh)

      // Far LOD is a camera-facing *single tree*, not a flat hillside-sized
      // clump. It shares exactly the same roots and live habitat as near LOD.
      const farGeometry = treeCards(false)
      const farMaterial = material.clone()
      farMaterial.defines = { ...farMaterial.defines, FOREST_BILLBOARD: 1 }
      farMaterial.onBeforeCompile = material.onBeforeCompile
      const farMesh = new THREE.InstancedMesh(farGeometry, farMaterial, 1)
      farMesh.count = 0
      this.farImpostors.push(farMesh)
    }
    this.renderer.setRenderTarget(previousTarget)
    this.renderer.setClearColor(clearColor, clearAlpha)
  }

  configure(env: EnvironmentDef, type: VolcanoType, params: Params) {
    if (this.rebuildTimer !== null) clearTimeout(this.rebuildTimer)
    this.rebuildTimer = null
    this.env = env
    this.type = type
    this.params = params
    this.nearProgress = 0
    this.lastX = Infinity
    for (const model of this.models.flat()) for (const part of model.parts) part.mesh.count = 0
    this.buildStands()
  }

  private buildStands() {
    this.clearChunks()
    this.stands = this.impostors.map(() => [])
    if (!this.impostors.length) return
    const conifer = this.env.id === 'mountain' || this.env.id === 'glacier'
    const observed = hasLandCover(this.env.id)
    // Match the old stands' canopy density with individually placed trees
    // around the volcano/orbit, but retain a cheap sparse horizon.
    for (const step of [28, 90]) {
      const limit = Math.ceil((step === 28 ? 9000 : 18900) / step)
      for (let iz = -limit; iz <= limit; iz++) for (let ix = -limit; ix <= limit; ix++) {
        const hash = (n: number) => { const v = Math.sin(n * 127.1 + ix * 311.7 + iz * 74.7) * 43758.5453; return v - Math.floor(v) }
        const x = (ix + (hash(1) - 0.5) * 0.9) * step
        const z = (iz + (hash(2) - 0.5) * 0.9) * step
        if ((Math.hypot(x, z) <= 9000) !== (step === 28)) continue
        const cover = landCoverAt(this.env.id, x, z)
        if (observed ? hash(8) > forestCoverChance(cover, this.env.veg) : hash(3) > this.env.veg * 0.6) continue
        const y = this.terrain.renderedHeight(x, z)
        const surface = this.terrain.forestSurfaceAt(x, z)
        if (y < this.env.seaLevel + 20 || y > treeLineLimit(this.params.snowLine) ||
          !forestCanGrow(surface.vegetation, surface.snow)) continue
        const species = conifer ? (hash(4) < 0.65 ? 0 : 1)
          : this.env.id === 'rift' || this.env.id === 'fault' ? 2 : hash(4) < 0.7 ? 3 : 2
        const sample = 35
        const normal = new THREE.Vector3(
          y - this.terrain.renderedHeight(x + sample, z), sample,
          y - this.terrain.renderedHeight(x, z + sample),
        ).normalize()
        this.stands[species].push({
          x, y, z, angle: hash(5) * Math.PI * 2, size: 0.8 + hash(6) * 0.4,
          nx: normal.x, ny: normal.y, nz: normal.z,
        })
      }
    }
    this.buildChunks()
  }

  private clearChunks() {
    for (const { mesh, farMesh } of this.chunks) {
      this.group.remove(mesh, farMesh)
      mesh.dispose()
      farMesh.dispose()
      mesh.geometry.dispose()
      farMesh.geometry.dispose()
    }
    this.chunks = []
  }

  private buildChunks() {
    const chunkSize = 6000
    for (let species = 0; species < this.impostors.length; species++) {
      const template = this.impostors[species]
      const buckets = new Map<string, Stand[]>()
      for (const stand of this.stands[species] ?? []) {
        const key = `${Math.floor(stand.x / chunkSize)},${Math.floor(stand.z / chunkSize)}`
        const bucket = buckets.get(key)
        if (bucket) bucket.push(stand)
        else buckets.set(key, [stand])
      }
      for (const stands of buckets.values()) {
        const geometry = template.geometry.clone()
        const normals = new THREE.InstancedBufferAttribute(new Float32Array(stands.length * 3), 3)
        geometry.setAttribute('aGroundNormal', normals)
        const mesh = new THREE.InstancedMesh(geometry, template.material, stands.length)
        const farTemplate = this.farImpostors[species]
        const farGeometry = farTemplate.geometry.clone()
        farGeometry.setAttribute('aGroundNormal', normals)
        const farMesh = new THREE.InstancedMesh(farGeometry, farTemplate.material, stands.length)
        farMesh.instanceMatrix = mesh.instanceMatrix
        mesh.receiveShadow = true
        farMesh.receiveShadow = true
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
        for (let i = 0; i < stands.length; i++) {
          const s = stands[i]
          minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x)
          minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y)
          minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z)
          // Root elevation comes from the live mesh texture in the vertex
          // shader, not from a stale stand centre measured before formation.
          this.dummy.position.set(s.x, 0, s.z)
          this.dummy.rotation.set(0, s.angle, 0)
          this.dummy.scale.setScalar(s.size)
          this.dummy.updateMatrix()
          mesh.setMatrixAt(i, this.dummy.matrix)
          normals.setXYZ(i, s.nx, s.ny, s.nz)
        }
        mesh.instanceMatrix.needsUpdate = true
        mesh.boundingSphere = new THREE.Sphere(
          new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2 + 15, (minZ + maxZ) / 2),
          Math.hypot((maxX - minX) / 2 + 100, (maxY - minY) / 2 + this.type.profile.height + 100, (maxZ - minZ) / 2 + 100),
        )
        farMesh.boundingSphere = mesh.boundingSphere.clone()
        farMesh.visible = false
        this.group.add(mesh, farMesh)
        this.chunks.push({ mesh, farMesh })
      }
    }
  }

  setProgress(progress: number) {
    if (progress !== this.nearProgress) {
      this.lastX = Infinity
      this.nearProgress = progress
    }
  }

  setParams(params: Params) {
    const snowChanged = this.params?.snowLine !== params.snowLine
    this.params = params
    if (snowChanged) {
      if (this.rebuildTimer !== null) clearTimeout(this.rebuildTimer)
      this.rebuildTimer = setTimeout(() => {
        this.rebuildTimer = null
        this.lastX = Infinity
        this.buildStands()
      }, 250)
    }
  }

  update(camera: THREE.Camera) {
    if (!this.env || !this.models.length) return
    const p = camera.position
    if (Math.hypot(p.x - this.lastX, p.z - this.lastZ, p.y - this.lastY) < 55) return
    this.lastX = p.x
    this.lastY = p.y
    this.lastZ = p.z
    for (const chunk of this.chunks) {
      const center = chunk.mesh.boundingSphere!.center
      const far = useFarForest(p.distanceToSquared(center))
      chunk.mesh.visible = !far
      chunk.farMesh.visible = far
    }
    const hadCasters = this.models.some((lods) => lods.some((model) => model.count > 0))
    for (const model of this.models.flat()) model.count = 0
    // Bound nearby terrain conservatively before skipping the detailed LOD.
    // Sampling the surrounding area avoids losing trees on a nearby high
    // ridge just because the ground directly below the camera is low.
    let nearbyHigh = this.terrain.renderedHeight(p.x, p.z)
    if (p.y - nearbyHigh > 1200) {
      for (const dx of [-360, 0, 360]) for (const dz of [-360, 0, 360]) {
        if (dx || dz) nearbyHigh = Math.max(nearbyHigh, this.terrain.renderedHeight(p.x + dx, p.z + dz))
      }
    }
    if (p.y - nearbyHigh > 1700) {
      for (const model of this.models.flat()) for (const part of model.parts) part.mesh.count = 0
      if (hadCasters) this.shadowVersion++
      return
    }
    const step = 12
    const range = 160
    const cx = Math.round(p.x / step), cz = Math.round(p.z / step)
    const conifer = this.env.id === 'mountain' || this.env.id === 'glacier'
    const observed = hasLandCover(this.env.id)
    for (let iz = cz - 14; iz <= cz + 14; iz++) for (let ix = cx - 14; ix <= cx + 14; ix++) {
      // Stable position and species per grid square, independent of camera motion.
      const hash = (n: number) => { const v = Math.sin(n * 127.1 + ix * 311.7 + iz * 74.7) * 43758.5453; return v - Math.floor(v) }
      const x = (ix + hash(1) - 0.5) * step
      const z = (iz + hash(2) - 0.5) * step
      const horizontal = Math.hypot(x - p.x, z - p.z)
      if (horizontal > range) continue
      // Thin the outer fringe gradually instead of revealing a hard circle.
      if (horizontal > 80 && hash(7) > (range - horizontal) / 80) continue
      const cover = landCoverAt(this.env.id, x, z)
      if (observed ? hash(8) > forestCoverChance(cover, this.env.veg) : hash(3) > this.env.veg) continue
      const y = this.terrain.renderedHeight(x, z)
      const surface = this.terrain.forestSurfaceAt(x, z)
      if (y < this.env.seaLevel + 20 || y > treeLineLimit(this.params.snowLine) ||
        !forestCanGrow(surface.vegetation, surface.snow)) continue
      const cameraDistance = Math.hypot(horizontal, p.y - y)
      if (cameraDistance > 1200) continue
      const species = conifer ? (hash(4) < 0.65 ? 0 : 1)
        : this.env.id === 'rift' || this.env.id === 'fault' ? 2
          : hash(4) < 0.7 ? 3 : 2
      const model = this.models[species][cameraDistance < 130 ? 0 : 1]
      if (model.count >= this.capacity) continue
      this.dummy.position.set(x, y, z)
      this.dummy.rotation.set(0, hash(5) * Math.PI * 2, 0)
      this.dummy.scale.setScalar(0.72 + hash(6) * 0.56)
      this.dummy.updateMatrix()
      for (const part of model.parts) {
        this.matrix.multiplyMatrices(this.dummy.matrix, part.transform)
        part.mesh.setMatrixAt(model.count, this.matrix)
      }
      model.count++
    }
    for (const model of this.models.flat()) for (const part of model.parts) {
      part.mesh.count = model.count
      part.mesh.instanceMatrix.needsUpdate = true
    }
    if (hadCasters || this.models.some((lods) => lods.some((model) => model.count > 0))) this.shadowVersion++
  }

  dispose() {
    if (this.rebuildTimer !== null) clearTimeout(this.rebuildTimer)
    this.clearChunks()
    const modelMaterials = new Set<THREE.Material>()
    const modelTextures = new Set<THREE.Texture>()
    for (const model of this.models.flat()) for (const { mesh } of model.parts) {
      mesh.geometry.dispose()
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) modelMaterials.add(material)
    }
    for (const material of modelMaterials) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) modelTextures.add(value)
      material.dispose()
    }
    for (const texture of modelTextures) texture.dispose()
    for (const mesh of this.impostors) {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    for (const mesh of this.farImpostors) {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    for (const target of this.impostorTargets) target.dispose()
    this.ktx.dispose()
  }
}
