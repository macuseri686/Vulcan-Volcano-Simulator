import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { landCoverAt, hasLandCover } from '../sim/landcover'
import { FAR_TREE_SCALE, treeFooting } from '../sim/forestLod'
import { TERRAIN_LIGHT_GLSL } from './terrainLight'
import { forestCoverChance, treeLineLimit } from '../sim/forestPlacement'
import { FOREST_GROUND_GLSL, forestCanGrow, MAX_TREE_SNOW, MIN_TREE_VEGETATION } from './forestGround'
import type { EnvironmentDef, Params, VolcanoType } from '../sim/data'
import type { Terrain } from './terrain'

type Part = { mesh: THREE.InstancedMesh; transform: THREE.Matrix4 }
type Model = { parts: Part[]; count: number }
type ForestChunk = { mesh: THREE.InstancedMesh; stands: Float32Array; species:number }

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
  private pointScale = { value: 1200 }
  private impostorTargets: THREE.WebGLRenderTarget[] = []
  private chunks: ForestChunk[] = []
  private mudTime={value:0}
  private nextLoss=Infinity
  private flooded=new Set<THREE.InstancedBufferAttribute>()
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
            if (lod === 1) {
              // Fade the detailed mesh after its leaf mask has been applied.
              // Leave a margin for camera motion between instance updates.
              material.transparent = true
              material.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
                shader.vertexShader = shader.vertexShader
                  .replace('#include <common>', '#include <common>\nvarying float vTreeDetail;')
                  .replace('#include <begin_vertex>', `#include <begin_vertex>
                    vTreeDetail=1.-smoothstep(96.,164.,distance(cameraPosition,instanceMatrix[3].xyz));`)
                shader.fragmentShader = shader.fragmentShader
                  .replace('#include <common>', '#include <common>\nvarying float vTreeDetail;')
                  .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
                    diffuseColor.a *= vTreeDetail;
                    if (diffuseColor.a < .005) discard;`)
              }
            }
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
      const target = new THREE.WebGLRenderTarget(256, 256, {
        depthBuffer:true, generateMipmaps:true, minFilter:THREE.LinearMipmapLinearFilter,
      })
      target.texture.colorSpace = THREE.SRGBColorSpace
      this.renderer.setRenderTarget(target)
      this.renderer.setClearColor(0x000000, 0)
      this.renderer.clear()
      this.renderer.render(scene, camera)
      this.impostorTargets.push(target)

      const geometry = new THREE.PlaneGeometry(halfWidth * 2, height * 1.16)
      geometry.translate(0,height*.53,0)
      const material = new THREE.MeshStandardMaterial({
        map:target.texture,transparent:true,depthWrite:false,alphaTest:.008,
        color: 0xffffff, roughness: 1, metalness: 0, envMapIntensity: 0.25,
      })
      material.color.setRGB(.56,.65,.46)
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms,this.terrain.light.uniforms)
        shader.uniforms.uTreeScale=this.pointScale
        shader.uniforms.uMudTime=this.mudTime
        shader.uniforms.tForestGround = { value: this.terrain.forestSurfaceTexture }
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
            attribute vec3 aGroundNormal;
            attribute float aInundation;
            uniform float uMudTime;
            varying vec3 vTerrainNormal;
            uniform float uTreeScale;
            varying vec2 vCanopy;
            ${TERRAIN_LIGHT_GLSL}
            ${FOREST_GROUND_GLSL}`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec3 root = (modelMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;
            vec4 ground = forestGroundAt(root.xz);
            float treeScale = length(instanceMatrix[1].xyz);
            root.y=ground.x;
            float standDistance=max(1.,distance(cameraPosition,root));
            vec3 right=vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x);
            vec3 localRight=transpose(mat3(instanceMatrix))*right/treeScale;
            float scale=1.0+smoothstep(${FAR_TREE_SCALE.start.toFixed(1)},${FAR_TREE_SCALE.end.toFixed(1)},standDistance)*${FAR_TREE_SCALE.gain.toFixed(2)};
            transformed=(localRight*position.x+vec3(0.,position.y,0.))*scale;
            if(aInundation>0.) transformed*=1.-smoothstep(aInundation,aInundation+.12,uMudTime);
            float pixels=${height.toFixed(1)}*scale*treeScale*uTreeScale/standDistance;
            vec2 shade=terrainLight(root);
            vCanopy=vec2(smoothstep(96.,164.,standDistance)*smoothstep(.65,3.,pixels),
              (1.-.67*shade.y)*(1.-min(.5,shade.x*1.7)));
            if (ground.y < ${MIN_TREE_VEGETATION} || ground.z >= ${MAX_TREE_SNOW})
              transformed *= 0.0;
            transformed.y += ground.x / treeScale;
            vTerrainNormal = normalize(mat3(viewMatrix) * aGroundNormal);`)
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainNormal;\nvarying vec2 vCanopy;')
          .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vTerrainNormal);')
          .replace('#include <alphatest_fragment>', `
            // Mip alpha is fractional leaf coverage, not a cutout. Recover
            // the colour of occupied texels before compositing it once.
            diffuseColor.rgb *= vCanopy.y/max(.2,diffuseColor.a);
            diffuseColor.a *= vCanopy.x;
            #include <alphatest_fragment>`)
      }
      // Templates only supply geometry/material; chunks allocate their exact
      // instance counts, so there is no species-wide truncation or huge reserve.
      const mesh = new THREE.InstancedMesh(geometry, material, 1)
      mesh.count = 0
      mesh.receiveShadow = true
      this.impostors.push(mesh)

    }
    this.renderer.setRenderTarget(previousTarget)
    this.renderer.setClearColor(clearColor, clearAlpha)
  }

  configure(env: EnvironmentDef, type: VolcanoType, params: Params, prepared?:ReturnType<typeof Forest.survey>) {
    if (this.rebuildTimer !== null) clearTimeout(this.rebuildTimer)
    this.rebuildTimer = null
    this.env = env
    this.type = type
    this.params = params
    this.nearProgress = 0
    this.lastX = Infinity
    for (const model of this.models.flat()) for (const part of model.parts) part.mesh.count = 0
    this.buildStands(prepared)
  }

  private buildStands(prepared?:ReturnType<typeof Forest.survey>) {
    this.clearChunks()
    if (!this.impostors.length) return
    const groups=prepared ?? Forest.survey(this.terrain,this.env,this.params)
    for (const {species,stands,matrices,normals,center,half} of groups) {
      const template=this.impostors[species]
      const geometry=template.geometry.clone()
      geometry.setAttribute('aGroundNormal',new THREE.InstancedBufferAttribute(normals,3))
      geometry.setAttribute('aInundation',new THREE.InstancedBufferAttribute(new Float32Array(stands.length/4),1))
      const mesh=new THREE.InstancedMesh(geometry,template.material,stands.length/4)
      mesh.instanceMatrix=new THREE.InstancedBufferAttribute(matrices,16)
      mesh.receiveShadow=true
      mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3().fromArray(center),
        Math.hypot(half[0]+100,half[1]+this.type.profile.height+100,half[2]+100))
      this.group.add(mesh)
      this.chunks.push({mesh,stands,species})
    }
  }

  static survey(terrain:Terrain,env:EnvironmentDef,params:Params) {
    const groups=new Map<string,{species:number;points:number[]}>()
    const conifer = env.id === 'mountain' || env.id === 'glacier'
    const observed = hasLandCover(env.id)
    // Match the old stands' canopy density with individually placed trees
    // around the volcano/orbit, but retain a cheap sparse horizon.
    for (const step of [28, 90]) {
      const limit = Math.ceil((step === 28 ? 9000 : 18900) / step)
      for (let iz = -limit; iz <= limit; iz++) for (let ix = -limit; ix <= limit; ix++) {
        const hash = (n: number) => { const v = Math.sin(n * 127.1 + ix * 311.7 + iz * 74.7) * 43758.5453; return v - Math.floor(v) }
        const x = (ix + (hash(1) - 0.5) * 0.9) * step
        const z = (iz + (hash(2) - 0.5) * 0.9) * step
        if ((Math.hypot(x, z) <= 9000) !== (step === 28)) continue
        const cover = landCoverAt(env.id, x, z)
        if (observed ? hash(8) > forestCoverChance(cover, env.veg) : hash(3) > env.veg * 0.6) continue
        const y = terrain.renderedHeight(x, z)
        const surface = terrain.forestSurfaceAt(x, z)
        if (y < env.seaLevel + 20 || y > treeLineLimit(params.snowLine) ||
          !forestCanGrow(surface.vegetation, surface.snow)) continue
        const species = conifer ? (hash(4) < 0.65 ? 0 : 1)
          : env.id === 'rift' || env.id === 'fault' ? 2 : hash(4) < 0.7 ? 3 : 2
        const sample = 16
        const east=terrain.renderedHeight(x+sample,z),west=terrain.renderedHeight(x-sample,z)
        const south=terrain.renderedHeight(x,z+sample),north=terrain.renderedHeight(x,z-sample)
        if (!treeFooting(y,east,west,north,south,env.id==='rift')) continue
        const normal = new THREE.Vector3(
          west-east, sample*2, north-south,
        ).normalize()
        const key=`${species}:${Math.floor(x/3000)},${Math.floor(z/3000)}`
        let group=groups.get(key)
        if (!group) groups.set(key,group={species,points:[]})
        group.points.push(x,y,z,hash(5)*Math.PI*2,.8+hash(6)*.4,normal.x,normal.y,normal.z)
      }
    }
    const dummy=new THREE.Object3D(), point=new THREE.Vector3()
    return Array.from(groups.values(),({species,points})=>{
      const count=points.length/8
      const stands=new Float32Array(count*4), normals=new Float32Array(count*3)
      const matrices=new Float32Array(count*16), bounds=new THREE.Box3()
      for(let i=0;i<count;i++){
        const j=i*8, x=points[j],y=points[j+1],z=points[j+2],angle=points[j+3],size=points[j+4]
        bounds.expandByPoint(point.set(x,y,z))
        stands.set([x,z,angle,size],i*4)
        normals.set([points[j+5],points[j+6],points[j+7]],i*3)
        // The shader gets root elevation from the live mesh, not the survey.
        dummy.position.set(x,0,z)
        dummy.rotation.set(0,angle,0)
        dummy.scale.setScalar(size)
        dummy.updateMatrix()
        dummy.matrix.toArray(matrices,i*16)
      }
      const center=bounds.getCenter(point).toArray()
      center[1]+=15
      return {species,stands,normals,matrices,center,half:bounds.getSize(point).multiplyScalar(.5).toArray()}
    })
  }

  private clearChunks() {
    this.flooded.clear()
    for (const { mesh } of this.chunks) {
      this.group.remove(mesh)
      mesh.dispose()
      mesh.geometry.dispose()
    }
    this.chunks = []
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

  /** Assign arrival times once, in the same budgeted job as the channel.
   * Each segment tests only stands in the adjacent 3 km survey tiles. */
  *inundate(p:Float32Array, columns:number, arrival:Float32Array, start:number) {
    const stride=columns*3, last=stride-3
    const tiles=new Map<string,ForestChunk[]>()
    for(const chunk of this.chunks) {
      const key=`${Math.floor(chunk.stands[0]/3000)},${Math.floor(chunk.stands[1]/3000)}`
      const group=tiles.get(key)??[]
      group.push(chunk)
      tiles.set(key,group)
    }
    for(let i=1;i<arrival.length;i++){
      if(i%8===0) yield
      const a=(i-1)*stride,b=i*stride
      const ax=(p[a]+p[a+last])*.5,az=(p[a+2]+p[a+last+2])*.5
      const bx=(p[b]+p[b+last])*.5,bz=(p[b+2]+p[b+last+2])*.5
      const dx=bx-ax,dz=bz-az,len2=dx*dx+dz*dz
      if(len2<.01) continue
      const ra=Math.hypot(p[a]-ax,p[a+2]-az),rb=Math.hypot(p[b]-bx,p[b+2]-bz)
      const radius=Math.max(ra,rb)
      const x0=Math.floor((Math.min(ax,bx)-radius)/3000),x1=Math.floor((Math.max(ax,bx)+radius)/3000)
      const z0=Math.floor((Math.min(az,bz)-radius)/3000),z1=Math.floor((Math.max(az,bz)+radius)/3000)
      for(let x=x0;x<=x1;x++) for(let z=z0;z<=z1;z++) for(const {stands,mesh} of tiles.get(`${x},${z}`)??[]){
        const times=mesh.geometry.attributes.aInundation as THREE.InstancedBufferAttribute
        let changed=false
        for(let j=0;j<stands.length;j+=4){
          const u=stands[j]-ax,v=stands[j+1]-az
          const along=(u*dx+v*dz)/len2
          if((i===1 && along<0) || (i===arrival.length-1 && along>1)) continue
          const t=Math.min(1,Math.max(0,along))
          const r=ra+(rb-ra)*t
          const d2=(u-dx*t)**2+(v-dz*t)**2
          if(d2>=r*r*.91) continue
          const at=start+arrival[i-1]+(arrival[i]-arrival[i-1])*t+.18*d2/(r*r)
          const old=times.getX(j/4)
          if(old && old<=at) continue
          times.setX(j/4,at)
          changed=true
        }
        if(changed) {
          this.flooded.add(times)
          times.needsUpdate=true
          this.lastX=Infinity
        }
      }
    }
  }

  setMudTime(time:number) {
    this.mudTime.value=time
    if(time>=this.nextLoss) this.lastX=Infinity
  }

  clearMud() {
    for(const times of this.flooded) {
      times.array.fill(0)
      times.needsUpdate=true
    }
    this.flooded.clear()
    this.nextLoss=this.lastX=Infinity
    this.mudTime.value=0
  }

  update(camera: THREE.Camera,pointScale:number) {
    this.pointScale.value=pointScale
    if (!this.env || !this.models.length) return
    const p = camera.position
    if (Math.hypot(p.x - this.lastX, p.z - this.lastZ, p.y - this.lastY) < 5) return
    this.lastX = p.x
    this.nextLoss=Infinity
    this.lastY = p.y
    this.lastZ = p.z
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
    // Near trees use the very same roots as the landscape cards. Never
    // replace a stand with a second random grid as the camera crosses it.
    for (const {mesh,stands,species} of this.chunks) {
      if (mesh.boundingSphere!.distanceToPoint(p)>170) continue
      for (let i=0;i<stands.length;i+=4) {
      const x=stands[i],z=stands[i+1],angle=stands[i+2],size=stands[i+3]
      const horizontal = Math.hypot(x - p.x, z - p.z)
      if (horizontal > 170) continue
      const at=mesh.geometry.attributes.aInundation.getX(i/4)
      if(at>0) {
        if(at<=this.mudTime.value) continue
        this.nextLoss=Math.min(this.nextLoss,at)
      }
      const y = this.terrain.renderedHeight(x, z)
      const surface = this.terrain.forestSurfaceAt(x, z)
      if (y < this.env.seaLevel + 20 || y > treeLineLimit(this.params.snowLine) ||
        !forestCanGrow(surface.vegetation, surface.snow)) continue
      const cameraDistance = Math.hypot(horizontal, p.y - y)
      if (cameraDistance > 170) continue
      const model = this.models[species][0]
      if (model.count >= this.capacity) continue
      this.dummy.position.set(x, y, z)
      this.dummy.rotation.set(0,angle,0)
      this.dummy.scale.setScalar(size)
      this.dummy.updateMatrix()
      for (const part of model.parts) {
        this.matrix.multiplyMatrices(this.dummy.matrix, part.transform)
        part.mesh.setMatrixAt(model.count, this.matrix)
      }
      model.count++
      }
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
    for (const target of this.impostorTargets) target.dispose()
    this.ktx.dispose()
  }
}
