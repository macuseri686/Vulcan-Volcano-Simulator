import * as THREE from 'three'
import { packGeometry, unpackGeometry } from './siteBuffers'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { EnvironmentDef, Params, VolcanoType } from '../sim/data'
import { fbm2, GLSL_NOISE, mulberry32 } from '../lib/noise'
import type { Terrain } from './terrain'
import type { AssetLibrary } from './textures'
import { fissureTrace } from '../sim/terrainMath'
import { getLandCoverTile, hasLandCover, landCoverAt } from '../sim/landcover'
import { clipWetTriangle } from '../sim/shoreline'
import { demHeightClamped } from '../sim/dem'
import { COAST_BAND, COAST_RADIUS } from '../sim/coastalSurface'

type BankGeometry = { positions: number[]; uvs: number[]; colors: number[]; indices: number[] }
type PointXZ = { x: number; z: number }

/**
 * Tree stands follow observed forest cover; individual trees and stream
 * courses are approximations. Lake masks come from surveyed land cover.
 */
export class Landscape {
  readonly group = new THREE.Group()
  private readonly streamMaterial: THREE.MeshStandardMaterial
  private readonly bankMaterial: THREE.MeshStandardMaterial
  private readonly waterNormal: THREE.Texture
  private readonly waterTime: THREE.IUniform<number> = { value: 0 }
  private coastBank: THREE.Mesh | null = null
  private coastDetail: THREE.Mesh | null = null
  private radius = 0
  private isFissure = false

  constructor(private terrain: Terrain, assets?: AssetLibrary) {
    this.waterNormal = assets?.waterNormal.clone() ?? new THREE.Texture()
    this.waterNormal.wrapS = this.waterNormal.wrapT = THREE.RepeatWrapping
    this.waterNormal.repeat.set(0.005, 0.005)
    this.waterNormal.needsUpdate = true
    this.streamMaterial = new THREE.MeshStandardMaterial({
      color: 0x344f4c, roughness: 0.26, metalness: 0, side: THREE.DoubleSide,
      normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.08, 0.08),
      envMapIntensity: 1.1,
    })
    this.streamMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uWaterTime = this.waterTime
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uWaterTime;
          attribute float aWave;
          varying vec3 vLake;`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          float normalPhaseA = dot(position.xz, vec2(0.025, 0.013)) + uWaterTime * 0.7;
          float normalPhaseB = dot(position.xz, vec2(-0.011, 0.038)) + uWaterTime * 0.95;
          float lakeWaveSin = sin(normalPhaseA);
          float lakeCrestDerivative = .36 * pow(max(0.0, lakeWaveSin), 2.0) * cos(normalPhaseA);
          vec2 lakeGradient = (1.15 * cos(normalPhaseA) + lakeCrestDerivative) * vec2(0.025, 0.013)
            + 0.55 * cos(normalPhaseB) * vec2(-0.011, 0.038);
          objectNormal = normalize(vec3(-lakeGradient.x * aWave*.15, 1.0, -lakeGradient.y * aWave*.15));`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float waveA = dot(position.xz, vec2(0.025, 0.013)) + uWaterTime * 0.7;
          float waveB = dot(position.xz, vec2(-0.011, 0.038)) + uWaterTime * 0.95;
          float peak = pow(max(0.0, sin(waveA)), 3.0);
          transformed.y += (sin(waveA) * 1.15 + sin(waveB) * 0.55 + peak * .12) * aWave*.15;
          vLake = vec3(position.xz,aWave);`)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vLake;\n${GLSL_NOISE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float silt = vfbm(vLake.xy*.0017+13.5);
          float shoal=1.-smoothstep(.0,.85,vLake.z+(silt-.5)*.39);
          diffuseColor.rgb *= .72+silt*.54;
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.119,.131,.082),shoal*.68);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          #ifdef USE_NORMALMAP_TANGENTSPACE
            vec2 rippleUv = vNormalMapUv;
            vec2 rippleWarp = vec2(vnoise(rippleUv * 0.23 + 17.0),
                                   vnoise(rippleUv * 0.23 + 71.0)) - 0.5;
            vec2 q = rippleUv + rippleWarp * 1.2;
            mat2 rotation = mat2(0.8, -0.6, 0.6, 0.8);
            vec3 a = texture2D(normalMap, q).xyz * 2.0 - 1.0;
            vec3 b = texture2D(normalMap, rotation * q * 0.63 + 0.37).xyz * 2.0 - 1.0;
            vec3 c = texture2D(normalMap, rotation * q * 1.47 + 0.71).xyz * 2.0 - 1.0;
            float blend = vnoise(rippleUv * 0.12 + 9.0);
            vec3 rippleN = normalize(a * (0.38 + blend * 0.2) + b * (0.42 - blend * 0.2) + c * 0.2);
            rippleN.xy *= normalScale*(.27+.73*vLake.z);
            normal = normalize(tbn * rippleN);
          #endif`)
    }
    this.bankMaterial = new THREE.MeshStandardMaterial({
      map: assets?.textures.sand.albedo ?? null, vertexColors: true, transparent: true,
      depthWrite: false, roughness: 0.98, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    })
  }

  update(time: number) {
    this.waterTime.value = time
    this.waterNormal.offset.set(time * 0.002, time * 0.001)
  }

  private newBank(): BankGeometry {
    return { positions: [], uvs: [], colors: [], indices: [] }
  }

  private addBank(bank: BankGeometry, a: PointXZ, b: PointXZ, nx: number, nz: number, width: number, waterLevel = -Infinity, innerLift = 4.3) {
    const base = bank.positions.length / 3
    for (const [point, distance] of [[a, 0], [b, 0], [a, width], [b, width]] as const) {
      const x = point.x + nx * distance
      const z = point.z + nz * distance
      const ground = this.terrain.renderedHeight(x, z)
      const y = distance === 0 ? Math.max(ground + innerLift, waterLevel + 0.3) : ground + 2.5
      bank.positions.push(x, y, z)
      bank.uvs.push(x / 18, z / 18)
      // Dark wet sediment at the waterline fading into the existing ground.
      const wet = distance === 0
      bank.colors.push(wet ? 0.22 : 0.48, wet ? 0.20 : 0.42, wet ? 0.16 : 0.31, wet ? 0.82 : 0)
    }
    bank.indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
  }

  private finishBank(bank: BankGeometry): THREE.Mesh | null {
    if (!bank.indices.length) return null
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(bank.positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(bank.uvs, 2))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(bank.colors, 4))
    geometry.setIndex(bank.indices)
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(geometry, this.bankMaterial)
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    this.group.add(mesh)
    return mesh
  }

  packSite() {
    return this.group.children.map(child=>{
      const mesh=child as THREE.Mesh
      return {geometry:packGeometry(mesh.geometry), coast:mesh===this.coastDetail,
        bank:mesh.material===this.bankMaterial, order:mesh.renderOrder}
    })
  }

  build(env: EnvironmentDef, type: VolcanoType, params: Params, site?:ReturnType<Landscape['packSite']>) {
    this.clear()
    this.radius = type.profile.radius
    this.isFissure = type.id === 'fissure'
    if (site) {
      for (const {geometry,coast,bank,order} of site) {
        const mesh=new THREE.Mesh(unpackGeometry(geometry),
          coast ? this.terrain.material : bank ? this.bankMaterial : this.streamMaterial)
        mesh.frustumCulled=false
        mesh.renderOrder=order
        if (coast) {
          mesh.castShadow=mesh.receiveShadow=true
          mesh.customDepthMaterial=this.terrain.mesh.customDepthMaterial
          this.coastDetail=mesh
          this.terrain.setCoastReady(true)
        }
        this.group.add(mesh)
      }
      return
    }
    const rnd = mulberry32(7801 + env.id.length * 193)
    const observed = hasLandCover(env.id)
    // The Naivasha gorge has seasonal dry washes, not perennial blue streams.
    if (env.veg > 0.12 && env.id!=='rift') this.buildStreams(env, rnd)
    if (observed) this.buildObservedWater(env)
    if (env.water) this.rebuildCoast(env)
  }

  /** Hide the cached shoreline while the underlying terrain is changing. */
  suspendCoast() {
    if (this.coastDetail) this.coastDetail.visible = false
    this.terrain.setCoastReady(false)
  }

  rebuildCoast(env: EnvironmentDef) {
    this.terrain.setCoastReady(false)
    if (this.coastBank) {
      this.group.remove(this.coastBank)
      this.coastBank.geometry.dispose()
      this.coastBank = null
    }
    if (this.coastDetail) {
      this.group.remove(this.coastDetail)
      this.coastDetail.geometry.dispose()
      this.coastDetail = null
    }
    if (!env.water) return
    const terrain = this.terrain.mesh.geometry
    const positions = terrain.getAttribute('position')
    const index = terrain.index
    if (!index) return
    const detailPositions: number[] = [], detailNormals: number[] = [], detailUvs: number[] = []
    const detailSplat: number[] = [], detailExtra: number[] = [], detailForest: number[] = [], detailIndices: number[] = []
    const detailIce: number[] = [], detailShelter: number[] = [], detailCoast: number[] = []
    const detailBaseHeight: number[] = []
    const sourceBaseHeight = terrain.getAttribute('aBaseHeight')
    const sourceNormal = terrain.getAttribute('normal')
    const sourceUv = terrain.getAttribute('uv')
    const sourceSplat = terrain.getAttribute('aSplat')
    const sourceExtra = terrain.getAttribute('aExtra')
    const sourceForest = terrain.getAttribute('aForest')
    const sourceIce = terrain.getAttribute('aIce')
    const sourceShelter = terrain.getAttribute('aShelter')
    const sea = env.seaLevel
    const candidates: number[][] = []
    for (let i = 0; i < index.count; i += 3) {
      const ia = index.getX(i), ib = index.getX(i + 1), ic = index.getX(i + 2)
      const ya = positions.getY(ia), yb = positions.getY(ib), yc = positions.getY(ic)
      if (Math.min(ya, yb, yc) >= sea + COAST_BAND || Math.max(ya, yb, yc) <= sea - COAST_BAND) continue
      const radius = Math.min(...[ia, ib, ic].map(v => Math.hypot(positions.getX(v), positions.getZ(v))))
      if (radius > COAST_RADIUS + 1000) continue
      candidates.push([ia, ib, ic])
    }
    // Refine only the coastal band; preserve coverage even on very long
    // coastlines by reducing its subdivision rate, never dropping patches.
    // One subdivision count makes adjacent patch edges identical: no
    // T-junction cracks from independent per-triangle refinement levels.
    const subdivisions = Math.max(2, Math.min(12,
      Math.floor((Math.sqrt(1 + 8 * 350000 / Math.max(1, candidates.length)) - 3) / 2)))
    for (const vertices of candidates) {
      const grid: number[][] = []
      for (let j = 0; j <= subdivisions; j++) {
        grid[j] = []
        for (let k = 0; k <= subdivisions - j; k++) {
          const weights = [1 - (j + k) / subdivisions, j / subdivisions, k / subdivisions]
          const interpolate = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, component: number) =>
            weights.reduce((sum, weight, v) => sum + weight * attribute.getComponent(vertices[v], component), 0)
          const x = interpolate(positions, 0), z = interpolate(positions, 2)
          const reference = interpolate(positions, 1)
          grid[j][k] = detailPositions.length / 3
          detailPositions.push(x, this.terrain.coastHeight(x, z, reference), z)
          for (let c = 0; c < 3; c++) detailNormals.push(interpolate(sourceNormal, c))
          for (let c = 0; c < 2; c++) detailUvs.push(interpolate(sourceUv, c))
          for (let c = 0; c < 4; c++) detailSplat.push(interpolate(sourceSplat, c))
          for (let c = 0; c < 2; c++) detailExtra.push(interpolate(sourceExtra, c))
          detailForest.push(interpolate(sourceForest, 0))
          detailIce.push(interpolate(sourceIce, 0), interpolate(sourceIce, 1))
          detailShelter.push(interpolate(sourceShelter, 0))
          detailCoast.push(1, reference)
          detailBaseHeight.push(interpolate(sourceBaseHeight,0))
        }
      }
      for (let j = 0; j < subdivisions; j++) for (let k = 0; k < subdivisions - j; k++) {
        detailIndices.push(grid[j][k], grid[j + 1][k], grid[j][k + 1])
        if (k < subdivisions - j - 1)
          detailIndices.push(grid[j + 1][k], grid[j + 1][k + 1], grid[j][k + 1])
      }
    }
    if (detailIndices.length) {
      // Beach/wet-rock materials are shaded on the refined terrain itself;
      // no raised, rectangular bank ribbon is placed over the waterline.
      let detail = new THREE.BufferGeometry()
      detail.setAttribute('position', new THREE.Float32BufferAttribute(detailPositions, 3))
      detail.setAttribute('normal', new THREE.Float32BufferAttribute(detailNormals, 3))
      detail.setAttribute('uv', new THREE.Float32BufferAttribute(detailUvs, 2))
      detail.setAttribute('aSplat', new THREE.Float32BufferAttribute(detailSplat, 4))
      detail.setAttribute('aExtra', new THREE.Float32BufferAttribute(detailExtra, 2))
      detail.setAttribute('aForest', new THREE.Float32BufferAttribute(detailForest, 1))
      detail.setAttribute('aIce', new THREE.Float32BufferAttribute(detailIce, 2))
      detail.setAttribute('aShelter', new THREE.Float32BufferAttribute(detailShelter, 1))
      detail.setAttribute('aCoast', new THREE.Float32BufferAttribute(detailCoast, 2))
      detail.setAttribute('aBaseHeight', new THREE.Float32BufferAttribute(detailBaseHeight, 1))
      detail.setIndex(detailIndices)
      // Adjacent refined source triangles duplicated their shared edge.
      // Computing normals before welding made every patch a separate shaded
      // face, which amplified relief into long streaks down coastal banks.
      const welded = mergeVertices(detail,.01)
      detail.dispose()
      detail = welded
      detail.computeVertexNormals()
      this.coastDetail = new THREE.Mesh(detail, this.terrain.material)
      this.coastDetail.receiveShadow = true
      this.coastDetail.castShadow = true
      this.coastDetail.customDepthMaterial = this.terrain.mesh.customDepthMaterial
      this.coastDetail.frustumCulled = false
      this.group.add(this.coastDetail)
      this.terrain.setCoastReady(true)
    }
  }

  private buildObservedWater(env: EnvironmentDef) {
    const tile=getLandCoverTile(env.id)!
    const span = tile.span
    const n = tile.width
    const step = span / n
    const positions: number[] = []
    const indices: number[] = []
    const uvs: number[] = []
    const waveWeights: number[] = []
    // Cache the observed mask and smooth it before contouring; no square water
    // cells are drawn, and neighbouring cells share the same scalar values.
    const width = n + 3
    const raw = new Uint8Array(width * width)
    for (let row = -1; row <= n + 1; row++) for (let col = -1; col <= n + 1; col++) {
      const x = (col / n - 0.5) * span
      const z = (row / n - 0.5) * span
      raw[(row + 1) * width + col + 1] = landCoverAt(env.id, x, z) === 80 ? 1 : 0
    }
    const values = new Float32Array((n + 1) * (n + 1))
    for (let row = 0; row <= n; row++) for (let col = 0; col <= n; col++) {
      let sum = 0
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++)
        sum += raw[(row + dz + 1) * width + col + dx + 1]
      const edge=sum>0 && sum<9 ? (fbm2(col*.41,row*.41,3)-.5)*.33 : 0
      values[row * (n + 1) + col] = sum / 9 + edge
    }
    // A single equipotential surface per lake. Let raised islands and
    // headlands intersect the water instead of bending it up hillsides.
    const side = n + 1
    const labels = new Int32Array(side * side)
    const queue = new Int32Array(side * side)
    const levels: number[] = [0]
    const oceanComponents: boolean[] = [false]
    for (let start = 0; start < values.length; start++) {
      if (values[start] < 0.5 || labels[start]) continue
      const id = levels.length
      const elevations: number[] = []
      let head = 0, tail = 0
      let touchesBoundary = false
      queue[tail++] = start
      labels[start] = id
      while (head < tail) {
        const index = queue[head++]
        const row = Math.floor(index / side), col = index % side
        if (row === 0 || col === 0 || row === n || col === n) touchesBoundary = true
        if ((head - 1) % 8 === 0) {
          const x = (col / n - 0.5) * span
          const z = (row / n - 0.5) * span
          elevations.push(demHeightClamped(env.id,x,z) ?? this.terrain.renderedHeight(x, z))
        }
        for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const cx = col + dx, cz = row + dz
          if (cx < 0 || cx > n || cz < 0 || cz > n) continue
          const next = cz * side + cx
          if (!labels[next] && values[next] >= 0.5) {
            labels[next] = id
            queue[tail++] = next
          }
        }
      }
      elevations.sort((a, b) => a - b)
      const median = elevations[Math.floor(elevations.length / 2)]
      levels.push(median+.7)
      // The ocean is already rendered by the ocean mesh. Do not build
      // disconnected, terrain-hugging duplicate water triangles along it.
      oceanComponents.push(env.water && (touchesBoundary || median <= env.seaLevel + 10))
    }
    const beds=new Float32Array(labels.length).fill(NaN)
    for (let i=0;i<labels.length;i++) {
      const id=labels[i]
      if (id && !oceanComponents[id]) beds[i]=levels[id]
    }
    this.terrain.fitLakeBeds(side,step,beds,values)
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        const cell=row*side+col
        if (Math.max(values[cell],values[cell+1],values[cell+side],values[cell+side+1])<.18) continue
        const x = (col / n - 0.5) * span
        const z = (row / n - 0.5) * span
        const corners = [
          { x, z, value: values[row * (n + 1) + col] },
          { x: x + step, z, value: values[row * (n + 1) + col + 1] },
          { x: x + step, z: z + step, value: values[(row + 1) * (n + 1) + col + 1] },
          { x, z: z + step, value: values[(row + 1) * (n + 1) + col] },
        ]
        const cornerLabels = [
          labels[row * side + col], labels[row * side + col + 1],
          labels[(row + 1) * side + col + 1], labels[(row + 1) * side + col],
        ]
        // Tuck the water under the graded shore. The visible edge is the
        // intersection with the terrain, not a second raised bank ribbon.
        let component=cornerLabels.find(id=>id!==0)
        if (!component) {
          for (let r=Math.max(0,row-1);r<=Math.min(n,row+2) && !component;r++)
            for (let c=Math.max(0,col-1);c<=Math.min(n,col+2);c++)
              if (labels[r*side+c]) { component=labels[r*side+c]; break }
        }
        if (!component || oceanComponents[component]) continue
        const y = this.terrain.renderedHeight(x + step / 2, z + step / 2)
        // Ocean pixels are already rendered by the sea plane.
        if (env.water && y <= env.seaLevel + 10) continue
        for (const triangle of [[0, 1, 2], [0, 2, 3]]) {
          const { polygon: clipped } = clipWetTriangle(triangle.map((i) => corners[i]),.18)
          if (clipped.length < 3) continue
          const level = levels[component]
          const base = positions.length / 3
          for (const point of clipped) {
            positions.push(point.x, level, point.z)
            uvs.push(point.x, point.z)
            waveWeights.push(Math.max(0, Math.min(1, (point.value - 0.5) * 2)))
          }
          for (let k = 1; k < clipped.length - 1; k++) indices.push(base, base + k + 1, base + k)
        }
      }
    }
    if (!indices.length) return
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setAttribute('aWave', new THREE.Float32BufferAttribute(waveWeights, 1))
    geometry.setIndex(indices)
    const normals = new Float32Array(positions.length)
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    const mesh = new THREE.Mesh(geometry, this.streamMaterial)
    mesh.frustumCulled = false
    this.group.add(mesh)
  }

  private buildStreams(env: EnvironmentDef, rnd: () => number) {
    const positions: number[] = []
    const indices: number[] = []
    const uvs: number[] = []
    const waveWeights: number[] = []
    const banks = this.newBank()
    let rivers = 0
    for (let attempt = 0; attempt < 30 && rivers < 8; attempt++) {
      let x = (rnd() - 0.5) * 24000
      let z = (rnd() - 0.5) * 24000
      const path: THREE.Vector3[] = []
      for (let step = 0; step < 110; step++) {
        const y = this.terrain.renderedHeight(x, z)
        const disturbed = this.isFissure
          ? Math.abs(z)<3650 && Math.abs(x - fissureTrace(z,env.id)) < 800
          : Math.hypot(x, z) < this.radius * 1.6
        if (y < env.seaLevel + 10 || disturbed) break
        path.push(new THREE.Vector3(x, y, z))
        let best = y
        let bx = x, bz = z
        for (let d = 0; d < 8; d++) {
          const angle = d * Math.PI / 4
          const nx = x + Math.cos(angle) * 120
          const nz = z + Math.sin(angle) * 120
          const h = this.terrain.renderedHeight(nx, nz)
          if (h < best) { best = h; bx = nx; bz = nz }
        }
        if (bx === x && bz === z) break
        x = bx
        z = bz
      }
      if (path.length < 5) continue
      rivers++
      const smoothPath = new THREE.CatmullRomCurve3(path).getPoints(path.length * 3)
      const base = positions.length / 3
      for (let i = 0; i < smoothPath.length; i++) {
        const prev = smoothPath[Math.max(0, i - 1)]
        const next = smoothPath[Math.min(smoothPath.length - 1, i + 1)]
        const dx = next.x - prev.x, dz = next.z - prev.z
        const len = Math.hypot(dx, dz) || 1
        const half = 12 + i * 0.073
        for (const side of [-1, 0, 1]) {
          const px = smoothPath[i].x + side * dz / len * half
          const pz = smoothPath[i].z - side * dx / len * half
          positions.push(px, this.terrain.renderedHeight(px, pz) + 3, pz)
          uvs.push(px, pz)
          waveWeights.push(side === 0 ? 0.28 : 0)
        }
        if (i) {
          const v = base + i * 3
          indices.push(v - 3, v - 2, v, v - 2, v + 1, v,
            v - 2, v - 1, v + 1, v - 1, v + 2, v + 1)
          for (const side of [0, 2]) {
            const before = v - 3 + side, after = v + side
            const a = { x: positions[before * 3], z: positions[before * 3 + 2] }
            const b = { x: positions[after * 3], z: positions[after * 3 + 2] }
            const sign = side === 0 ? -1 : 1
            this.addBank(banks, a, b, sign * dz / len, -sign * dx / len, 14)
          }
        }
      }
    }
    if (!indices.length) return
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setAttribute('aWave', new THREE.Float32BufferAttribute(waveWeights, 1))
    geometry.setIndex(indices)
    const normals = new Float32Array(positions.length)
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    const mesh = new THREE.Mesh(geometry, this.streamMaterial)
    mesh.frustumCulled = false
    this.group.add(mesh)
    this.finishBank(banks)
  }

  private clear() {
    for (const child of [...this.group.children]) {
      this.group.remove(child)
      if (child instanceof THREE.Mesh) child.geometry.dispose()
    }
    this.coastBank = null
    this.coastDetail = null
  }

  dispose() {
    this.clear()
    this.streamMaterial.dispose()
    this.bankMaterial.dispose()
    this.waterNormal.dispose()
  }
}
