import * as THREE from 'three'
import { packGeometry, unpackGeometry } from './siteBuffers'
import type { EnvironmentDef, Params, VolcanoType } from '../sim/data'
import {
  WORLD_RADIUS,
  baseHeight,
  effectiveSnowLine,
  formationHeight,
  fissureTrace,
  terrainHeight,
  volcanoHeight,
  summitGroundCorrection,
} from '../sim/terrainMath'
import { clamp, fbm2, GLSL_NOISE, smoothstep } from '../lib/noise'
import { monotoneHermite } from '../lib/interpolation'
import { getLandCoverTile, landCoverAt, vegetationWeightAt, surfaceCoverPixels } from '../sim/landcover'
import type { AssetLibrary } from './textures'
import type { GroundTriangle } from './drape'
import { makeSnowTexture } from './snowTexture'
import { ROCK_ALBEDO_GLSL, ROCK_FRAME_GLSL, ROCK_LAYER_BLEND, ROCK_NORMAL_GLSL } from './rockMapping'
import { makeVentExcavation, ventFromSamples } from './ventExcavation'
import { updateIndexedNormals } from './updateNormals'
import { calderaFloorDepth, calderaClearing, calderaVentDepth, CALDERA_COVER_GLSL } from '../sim/calderaSequence'
import { fissureSection, riftRelief, riftBlock, type RiftSection } from '../sim/fissure'
import { RiftWalls, packSections, unpackSections } from './riftWalls'
import { submarineVent } from '../sim/submarine'
import { TerrainLight, TERRAIN_LIGHT_GLSL } from './terrainLight'
import { extendLakeLevels, lakeCoverage, lakeGround, refineLakeShore } from './lakeShore'
import { craterRotation } from '../sim/craterOrientation'
import { mappedIceWeight } from '../sim/glacier'
import { formationKeyframes } from '../sim/formation'
import { formationRockCover } from './formationCover'
import { DRY_TERRAIN_BLEND_GLSL } from './terrainBlend'
import { LavaRockFootprint } from './lavaRockFootprint'
import { TERRAIN_RINGS as RINGS, TERRAIN_SEGMENTS as SEGMENTS, terrainRingRadius, terrainRingIndex } from './terrainLayout'
import { COAST_BAND, COAST_RADIUS, coastalSurfaceHeight } from '../sim/coastalSurface'
import { GLSL_LAND_NOISE } from '../lib/noise'
import { BEACH_BLEND_GLSL } from './beachBlend'
import { COLUMBIA_CLOCK, COLUMBIA_RELIEF, COLUMBIA_SURFACE, regionalHeight } from './columbia'

const VERT_COUNT = (RINGS + 1) * SEGMENTS
const UV_SCALE = 1150

const GRID_N = 256
const GRID_EXTENT = 28000

/** Precomputed blast-scar delta field, baked while the scene idles so the
 * eruption frames only scale a fixed field instead of re-evaluating the
 * scar analytic over the whole survey grid (see prepareBlastField). */
interface BlastField {
  revision: number
  base: number
  target: number
  gridDelta: Float32Array
  edificeDelta: Float32Array
  edificeY0: Float32Array
  gridC: number
}

export class Terrain {
  readonly light = new TerrainLight()
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
  /** Shared live radial surface for tree roots; one texture for every forest
   * draw, so formation never has to rebuild thousands of tree transforms. */
  readonly forestSurfaceData = new Float32Array(VERT_COUNT * 4)
  readonly forestSurfaceTexture = new THREE.DataTexture(
    this.forestSurfaceData, SEGMENTS, RINGS + 1, THREE.RGBAFormat, THREE.FloatType,
  )
  private forestFullUpload = true
  // A single channel covering the overflow catchment, rather than the
  // full four-channel, horizon-wide tree texture on every animation tick.
  private ventHeights?: THREE.DataTexture
  get lavaGroundTexture(){
    return this.ventHeights??this.forestSurfaceTexture
  }
  private shader: any = null
  private floodMap?:THREE.Texture
  private geography?:THREE.Texture
  get regionalCoast(){return this.geography}
  private fractures?:THREE.Texture
  private iceHistory?:THREE.Texture
  private missoula?:THREE.Texture
  private regionalDeposit={value:0}
  private riftClock={value:-1}
  private regionalSite={value:0}
  private formationClock={value:0}
  private coverMask = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat)
  private coastReady = false
  private coastDepth: THREE.MeshDepthMaterial | null = null
  private coastReadyUniform = { value: 0 }
  private coastSeaUniform = { value: 0 }
  private shoreUniforms: Record<string, THREE.IUniform> = {
    tShoreField: { value: null }, uShoreExtent: { value: 34000 },
    uShoreTexel: { value: 1 / 1024 }, uShoreTime: { value: 0 }, uHasShore: { value: 0 },
  }
  private coverSpan = 1
  private hasCoverMask = false
  private uniforms: Record<string, THREE.IUniform> = {}

  private xs = new Float32Array(VERT_COUNT)
  private zs = new Float32Array(VERT_COUNT)
  private baseY = new Float32Array(VERT_COUNT)
  private volY = new Float32Array(VERT_COUNT)
  private distK = new Float32Array(VERT_COUNT)
  private skirt = new Float32Array(VERT_COUNT)
  private positions: Float32Array
  private progress = 0
  private snowProgress = 0
  private lastSnowWrite = 0
  private blastDamage = 0
  private ventCut: ReturnType<typeof makeVentExcavation> | null = null
  private normalTick = 0
  private grid: Float32Array | null = null
  private gridRow = 0
  private gridDamage = 0
  private revisionCount = 0
  private blastField: BlastField | null = null
  private blastFlushTick = 0
  private rockBoundary = new Float32Array(VERT_COUNT).fill(1)
  private rockRefuge = new Float32Array(VERT_COUNT)
  private rockDistance = new Float32Array(VERT_COUNT)
  private lavaRock = new Uint8Array(VERT_COUNT)
  private lavaFootprint = new LavaRockFootprint()
  private lavaHeatMap = new LavaRockFootprint()
  private flowHeat = 0
  /** Bounded lava-accumulation relief from cooled formation flows. Cooled streams
   * splat thickness here; it lifts the ground where lava pools, then settles back
   * to the surveyed shape as formation completes. */
  private depositGrid: Float32Array | null = null
  private depositN = 0
  private depositStep = 0
  private depositHalf = 0
  private env!: EnvironmentDef
  private type!: VolcanoType
  private params!: Params
  built = false

  /**
   * Construction keyframes. A volcano is not a height map faded in: the
   * sequence of shapes it passes through is the whole show, and it differs
   * by type. Deposit/burst boundaries are baked so transport and terrain
   * accumulation share a clock instead of one generic silhouette tween.
   */
   private formKeys: number[] = []
  private frames: Float32Array[] = []
  private riftSections?: (RiftSection | undefined)[]
  private riftBlockY?: Float32Array
  private walls?: RiftWalls
  private lakeDetail?: THREE.Mesh
  private lakeField?: {side:number;step:number;mask:Float32Array;extended:Float32Array}
  private lakeGrade?: (x:number,z:number,y:number)=>number
  private lakeCover?: (x:number,z:number)=>number
  private edifice: number[] = []
  private splat0 = new Float32Array(VERT_COUNT * 4)
  private splat1 = new Float32Array(VERT_COUNT * 4)
  private extra0 = new Float32Array(VERT_COUNT * 2)
  private extra1 = new Float32Array(VERT_COUNT * 2)
  private shelter = new Float32Array(VERT_COUNT)
  private shelter0 = new Float32Array(VERT_COUNT)
  private shelter1 = new Float32Array(VERT_COUNT)
  private splatW = -1

  constructor(assets?: AssetLibrary) {
    this.forestSurfaceTexture.onUpdate = () => { this.forestFullUpload = false }
    this.geometry = new THREE.BufferGeometry()
    this.positions = new Float32Array(VERT_COUNT * 3)

    // Radial LOD: dense at the vent, coarse toward the horizon.
    let k = 0
    for (let i = 0; i <= RINGS; i++) {
      const r = terrainRingRadius(i)
      for (let j = 0; j < SEGMENTS; j++) {
        const a = (j / SEGMENTS) * Math.PI * 2
        this.xs[k] = Math.cos(a) * r
        this.zs[k] = Math.sin(a) * r
        k++
      }
    }

    // Drop the outermost rings away below the horizon so the disc rim is
    // never a straight cut against the sky.
    for (let i = 0; i < VERT_COUNT; i++) {
      const r = Math.hypot(this.xs[i], this.zs[i])
      const t = clamp((r / WORLD_RADIUS - 0.86) / 0.14, 0, 1)
      this.skirt[i] = -t * t * 5200
    }

    const uvs = new Float32Array(VERT_COUNT * 2)
    const splat = new Float32Array(VERT_COUNT * 4)
    const extra = new Float32Array(VERT_COUNT * 2)
    const shelter = new Float32Array(VERT_COUNT)
    const forest = new Float32Array(VERT_COUNT)
    const ice = new Float32Array(VERT_COUNT * 2)
    for (let i = 0; i < VERT_COUNT; i++) {
      uvs[i * 2] = this.xs[i] / UV_SCALE
      uvs[i * 2 + 1] = this.zs[i] / UV_SCALE
      splat[i * 4] = 1
      extra[i * 2 + 1] = Math.hypot(this.xs[i], this.zs[i]) / 1000
      shelter[i] = 0.5
    }

    const indices: number[] = []
    for (let i = 1; i <= RINGS; i++) {
      const prev = (i - 1) * SEGMENTS
      const cur = i * SEGMENTS
      for (let j = 0; j < SEGMENTS; j++) {
        const jn = (j + 1) % SEGMENTS
        const a = prev + j
        const b = prev + jn
        const c = cur + j
        const d = cur + jn
        indices.push(a, d, c, a, b, d)
      }
    }

    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3))
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    this.geometry.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4))
    this.geometry.setAttribute('aCoast', new THREE.BufferAttribute(new Float32Array(VERT_COUNT * 2), 2))
    this.geometry.setAttribute('aExtra', new THREE.BufferAttribute(extra, 2))
    this.geometry.setAttribute('aShelter', new THREE.BufferAttribute(shelter, 1))
    this.geometry.setAttribute('aForest', new THREE.BufferAttribute(forest, 1))
    this.geometry.setAttribute('aIce', new THREE.BufferAttribute(ice, 2))
    this.geometry.setAttribute('aBaseHeight', new THREE.BufferAttribute(this.baseY, 1))
    this.geometry.setAttribute('aVentDepth', new THREE.BufferAttribute(new Float32Array(VERT_COUNT), 1))
    this.geometry.setAttribute('aRift', new THREE.BufferAttribute(new Float32Array(VERT_COUNT*4), 4))
    this.geometry.setAttribute('aBreakTime', new THREE.BufferAttribute(new Float32Array(VERT_COUNT), 1))
    this.geometry.setIndex(indices)
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), WORLD_RADIUS * 1.5)

    if (!assets) {
      // CPU-only terrain in the survey worker.
      this.material=new THREE.MeshStandardMaterial()
      this.mesh=new THREE.Mesh(this.geometry,this.material)
      return
    }
    const tex = assets.textures
    this.floodMap=assets.columbia
    this.geography=assets.geography
    this.fractures=assets.fractures
    this.iceHistory=assets.iceHistory
    this.missoula=assets.missoula
    // Keep the aerial detail texture available for the offline fallback.
    // The terrain surface uses the cooled-basalt photogrammetry set, sampled
    // triplanar at multiple world scales rather than stretched over walls.
    tex.detail.normal.repeat.set(1.0, 1.0)
    tex.detail.normal.needsUpdate = true

    this.material = new THREE.MeshStandardMaterial({
      map: tex.lava.albedo,
      normalMap: tex.lava.normal ?? tex.rock.normal,
      normalScale: new THREE.Vector2(0.82, 0.82),
      bumpMap: null,
      bumpScale: 0,
      roughness: 0.96,
      metalness: 0,
      dithering: true,
    })
    this.material.map!.repeat.set(1, 1)

    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.tRock = { value: tex.lava.albedo }
      shader.uniforms.tLavaPacked = { value: tex.lava.packed ?? tex.rock.normal }
      shader.uniforms.tAsh = { value: tex.ash.albedo }
      shader.uniforms.tSnow = { value: makeSnowTexture() }
      shader.uniforms.tGrass = { value: tex.grass.albedo }
      shader.uniforms.tForestFloor = { value: tex.forest.albedo }
      shader.uniforms.tForestNormal = { value: tex.forest.normal }
      shader.uniforms.tCoverMask = { value: this.env?.id==='columbia' ? this.geography : this.coverMask }
      Object.assign(shader.uniforms,this.light.uniforms)
      shader.uniforms.uCoverSpan = { value: this.coverSpan }
      shader.uniforms.uCoverTexel = { value: new THREE.Vector2(1 / this.coverMask.image.width, 1 / this.coverMask.image.height) }
      shader.uniforms.uColumbia=this.regionalSite
      shader.uniforms.tIceHistory={value:this.iceHistory}
      shader.uniforms.tMissoula={value:this.missoula}
      shader.uniforms.tLavaFootprint = { value: this.env?.id==='columbia' ? this.floodMap : this.lavaFootprint.texture }
      shader.uniforms.uLavaFootprintSpan = { value: this.lavaFootprint.half * 2 }
      shader.uniforms.tLavaHeatMap = { value: this.env?.id==='columbia' ? this.fractures : this.lavaHeatMap.texture }
      shader.uniforms.uRegionalDeposit=this.regionalDeposit
      shader.uniforms.uLavaHeatSpan = { value: this.lavaHeatMap.half * 2 }
      shader.uniforms.uLavaHeatStrength = { value: this.flowHeat }
      shader.uniforms.uHasCover = { value: this.hasCoverMask ? 1 : 0 }
      shader.uniforms.uSeaLevel = { value: this.env?.seaLevel ?? 0 }
      shader.uniforms.uHasOcean = { value: this.env?.water ? 1 : 0 }
      shader.uniforms.uKenya = { value: this.env?.id==='rift' ? 1 : 0 }
      shader.uniforms.uCoastSand = { value: this.env?.sand ?? 0 }
      shader.uniforms.uCoastReady = this.coastReadyUniform
      shader.uniforms.tSand = { value: tex.sand.albedo }
      shader.uniforms.tSandNormal = { value: tex.sand.normal }
      Object.assign(shader.uniforms, this.shoreUniforms)
      shader.uniforms.tMacro = { value: tex.detail.albedo }
      shader.uniforms.uAsh = { value: 0 }
      shader.uniforms.uHeat = { value: 0 }
      shader.uniforms.uFormation = this.formationClock
      shader.uniforms.uRiftTime = this.riftClock
      shader.uniforms.uCalderaCrater = { value: this.type?.id==='caldera' ? this.type.profile.crater : 0 }
      shader.uniforms.uVentRadius = { value: (this.type?.profile.crater ?? 470) / 1000 }
      shader.uniforms.uSnowLine = { value: this.params?.snowLine ?? 2800 }
      shader.uniforms.uSnowAmount = { value: this.env?.snow ?? 0 }
      shader.uniforms.uSnowSettlement = { value: this.snowProgress }
      shader.uniforms.uMouthCleared = { value: this.blastDamage }
      this.uniforms = shader.uniforms
      this.shader = shader

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          ${TERRAIN_LIGHT_GLSL}
          ${COLUMBIA_CLOCK}
          uniform sampler2D tIceHistory,tMissoula;
          varying vec4 vOutburst;
          varying float vSheet;
          uniform sampler2D tCoverMask;
          uniform sampler2D tLavaFootprint;
          uniform float uFormation;
          varying vec2 vSiteLight;
          attribute vec4 aSplat;
          attribute float aBaseHeight;
          attribute float aVentDepth;
          attribute vec4 aRift;
          attribute float aBreakTime;
          varying float vBreakTime;
          varying vec4 vRift;
          varying float vVentDepth;
          varying float vEdificeHeight;
          attribute vec2 aExtra;
          attribute float aShelter;
          attribute float aForest;
          attribute vec2 aIce;
          attribute vec2 aCoast;
          varying vec4 vSplat;
          varying vec2 vExtra;
          varying float vShelter;
          varying float vForest;
          varying vec2 vIce;
          varying vec2 vCoast;
          varying float vSlope;
          varying float vElev;
          varying vec3 vTerrainPos;
          varying vec3 vTerrainNormal;`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          vSlope = normalize(objectNormal).y;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          ${COLUMBIA_RELIEF}
          vSheet=regionalIce;
          vOutburst=outburst;
          vEdificeHeight = abs(position.y-aBaseHeight);
          vSiteLight = terrainLight(position);
          vVentDepth = aVentDepth;
          vRift = aRift;
          vBreakTime = aBreakTime;
          vSplat = aSplat;
          vExtra = aExtra;
          vShelter = aShelter;
          vForest = aForest;
           vIce = aIce;
           vCoast = aCoast;
          // Shore patches were cut from the original survey. Incision must
          // never discard inland triangles that drop through the coastal band.
          if(uColumbia>.5 && aCoast.x<.5)vCoast.y=position.y;
          vElev = transformed.y;
          vTerrainPos = transformed;
          vTerrainNormal = normalize(objectNormal);`,
        )

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec4 vSplat;
          varying vec2 vExtra;
          varying float vShelter;
          varying float vForest;
          varying vec2 vIce;
          varying float vSheet;
          varying vec4 vOutburst;
          varying vec2 vCoast;
          varying float vSlope;
          varying float vElev;
          varying vec3 vTerrainPos;
          varying vec3 vTerrainNormal;
          varying vec2 vSiteLight;
          uniform sampler2D tRock;
          varying float vEdificeHeight;
          uniform sampler2D tLavaPacked;
          uniform sampler2D tAsh;
          uniform sampler2D tSnow;
          uniform sampler2D tGrass;
          uniform sampler2D tForestFloor;
          uniform sampler2D tForestNormal;
          uniform sampler2D tCoverMask;
          uniform float uCoverSpan;
          uniform vec2 uCoverTexel;
          uniform sampler2D tLavaFootprint;
          uniform float uLavaFootprintSpan;
          ${COLUMBIA_CLOCK}
          uniform float uLavaHeatSpan;
          uniform float uLavaHeatStrength;
          uniform float uHasCover;
          uniform float uSeaLevel;
          uniform float uHasOcean;
          uniform float uKenya;
          uniform float uCoastSand;
          uniform float uCoastReady;
          uniform sampler2D tSand;
          uniform sampler2D tSandNormal;
          uniform sampler2D tShoreField;
          uniform float uShoreExtent, uShoreTexel, uShoreTime, uHasShore;
          uniform sampler2D tMacro;
          uniform float uAsh;
          uniform float uHeat;
          uniform float uFormation;
          varying float vBreakTime;
          varying vec4 vRift;
          uniform float uCalderaCrater;
          varying float vVentDepth;
          uniform float uVentRadius;
          uniform float uSnowLine;
          uniform float uSnowAmount;
          uniform float uSnowSettlement;
          uniform float uMouthCleared;
          ${GLSL_NOISE}
          ${GLSL_LAND_NOISE}
          ${CALDERA_COVER_GLSL}
          ${BEACH_BLEND_GLSL}
          ${ROCK_FRAME_GLSL}
          ${DRY_TERRAIN_BLEND_GLSL}

          float filteredForestCover(vec2 uv) {
            if(uHasCover<.5)return 0.0;
            vec2 d=uCoverTexel*.8;
            return texture2D(tCoverMask,clamp(uv,0.0,1.0)).r*.4+
              texture2D(tCoverMask,clamp(uv+vec2(d.x,0.0),0.0,1.0)).r*.15+
              texture2D(tCoverMask,clamp(uv-vec2(d.x,0.0),0.0,1.0)).r*.15+
              texture2D(tCoverMask,clamp(uv+vec2(0.0,d.y),0.0,1.0)).r*.15+
              texture2D(tCoverMask,clamp(uv-vec2(0.0,d.y),0.0,1.0)).r*.15;
          }

          // Cellular fractures belong only to mapped glacier ice. Rock uses
          // the photographed albedo/normal pair, with no invented grooves.
          float iceJointField(vec2 p) {
            p += vec2(vnoise(p * 0.27 + 7.1), vnoise(p * 0.27 - 3.7)) * 0.45;
            vec2 cell = floor(p);
            vec2 f = fract(p);
            float first = 10.0;
            float second = 10.0;
            for (int y = -1; y <= 1; y++) {
              for (int x = -1; x <= 1; x++) {
                vec2 offset = vec2(float(x), float(y));
                vec2 jitter = vec2(vhash(cell + offset), vhash(cell + offset + 37.1));
                vec2 d = offset + 0.18 + jitter * 0.64 - f;
                float distance = dot(d, d);
                if (distance < first) { second = first; first = distance; }
                else { second = min(second, distance); }
              }
            }
            return sqrt(second) - sqrt(first);
          }

          // Blend independently offset samples across large cells. The
          // transitions are continuous, but the source image no longer
          // repeats at a fixed world-space interval.
          vec2 snowOffset(vec2 cell) {
            return vec2(vhash(cell + 31.7), vhash(cell + 87.3)) * 19.0;
          }
          vec3 snowSample(vec2 uv) {
            vec2 grid = uv * 0.23;
            vec2 cell = floor(grid);
            vec2 f = smoothstep(vec2(0.0), vec2(1.0), fract(grid));
            vec3 a = texture2D(tSnow, uv + snowOffset(cell)).rgb;
            vec3 b = texture2D(tSnow, uv + snowOffset(cell + vec2(1.0, 0.0))).rgb;
            vec3 c = texture2D(tSnow, uv + snowOffset(cell + vec2(0.0, 1.0))).rgb;
            vec3 d = texture2D(tSnow, uv + snowOffset(cell + vec2(1.0, 1.0))).rgb;
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }`,
        )
        .replace(
          '#include <map_fragment>',
          `
          vec2 baseUv = vMapUv;
          vec3 projectionNormal = normalize(vTerrainNormal);
          if (vCoast.x > 0.5 && length(vTerrainPos.xz) >= ${COAST_RADIUS.toFixed(1)}) discard;
          // Replace the coarse mesh in a bounded coastal band, not another
          // raised decorative strip laid over its straight triangle edges.
          if (uCoastReady > 0.5 && length(vTerrainPos.xz) < ${COAST_RADIUS.toFixed(1)}) {
            float reference = vCoast.x > 0.5 || uColumbia>.5 ? vCoast.y : vElev;
            bool inCoast = abs(reference - uSeaLevel) < ${COAST_BAND.toFixed(1)};
            if ((vCoast.x < 0.5 && inCoast) || (vCoast.x > 0.5 && !inCoast)) discard;
          }
          float groundDistance = length(cameraPosition - vTerrainPos);
          vec2 coverUv = baseUv * (1150.0 / uCoverSpan) + 0.5;
          float inCover = step(0.0, coverUv.x) * step(coverUv.x, 1.0) *
            step(0.0, coverUv.y) * step(coverUv.y, 1.0);
          vec2 coverWarp = (vec2(landFbm(vTerrainPos.xz*.007+7.1),
            landFbm(vTerrainPos.xz*.008-13.2))-.5)*uCoverTexel*2.4;
          float forestCover = filteredForestCover(coverUv+coverWarp) * inCover * uHasCover;
          vec2 warp = vec2(
            vnoise(vTerrainPos.xz * 0.0013 + vec2(3.1, 8.7)),
            vnoise(vTerrainPos.xz * 0.0015 + vec2(17.3, 2.4))
          ) - 0.5;
          vec2 tuv = baseUv + warp * 0.35;
          // Rock albedo is projected from all three axes. A flat XZ projection
          // smears vertically on the steep cone flanks, which is the single
          // biggest "painted drapery" tell; the triplanar blend keeps the
          // stone granularity square on walls, spurs and crater rims.
          // Blend across mesh edges; face derivatives switch photographs
          // abruptly on neighbouring triangles of the same slope.
          vec3 tn = max(abs(projectionNormal)-vec3(.32),vec3(0.0));
          tn = pow(tn, vec3(2.0));
          tn /= max(tn.x + tn.y + tn.z, 1e-4);
          ${ROCK_ALBEDO_GLSL}
          // Cooled-lava scalar data arrives packed from one sampled texture:
          // R = roughness, G = ambient occlusion, B = displacement height.
          vec3 cLavaPack = rockSample(tLavaPacked, triUvX).rgb * tn.x +
            rockSample(tLavaPacked, triUvY).rgb * tn.y + rockSample(tLavaPacked, triUvZ).rgb * tn.z;
          float cLavaRough = cLavaPack.r;
          float cLavaAO = cLavaPack.g;
          float cLavaHeight = cLavaPack.b;
          vec3 rockPhoto = mix(cRock, cRockB, ${ROCK_LAYER_BLEND.toFixed(9)});
          vec3 cAsh  = terrainPhoto(tAsh,vTerrainPos,230.0,tn);
          vec3 cSnow = vec3(0.5);
          vec2 grassUv = vTerrainPos.xz / 12.0 + warp * .1;
          vec2 sandUv = vTerrainPos.xz / 18.0 + warp * .1;
          vec3 cGrass= terrainPhoto(tGrass,vTerrainPos,12.0,tn);
          vec3 cSand = terrainPhoto(tSand,vTerrainPos,18.0,tn);
          // Two differently oriented, incommensurate scales prevent a single
          // photograph's features from repeating in a visible grid.
          mat2 turn = mat2(0.73, -0.68, 0.68, 0.73);
          if (uSnowAmount > 0.005) {
            cSnow = snowSample(tuv * 7.0);
            cSnow = mix(cSnow, texture2D(tSnow, turn * tuv * 4.37 + 0.31).rgb, 0.25);
          }
          // These samples arrive linear-decoded, so their mid-grey sits near
          // 0.1 and every smoothstep above it would stay shut. Renormalise to
          // a usable 0..1 range before using them as masks.
          // Broad masks must not magnify the square edges/tonal patches of
          // a photographed tile into landscape-sized material blocks.
          float macro = landFbm(vTerrainPos.xz * 0.0007 + 3.0);
          float macro2 = landFbm(vTerrainPos.xz * 0.0024 + 13.0);
          float macro3 = landFbm(vTerrainPos.xz * 0.0073 + 41.0);
          float grain = terrainPhoto(tMacro,vTerrainPos,128.0,tn).r;

          float nearV = smoothstep(6.0, 0.25, vExtra.y);
          float heat = uHeat * smoothstep(4.5, 0.15, vExtra.y);
          float surveyedIce = vIce.x * (1.0 - smoothstep(8.0, 100.0, abs(vElev - vIce.y)));
          float ablationIce = surveyedIce * (1.0 - smoothstep(1700.0, 2800.0, vElev));

          vec4 w = vSplat;
          float spatter = vRift.x*smoothstep(vBreakTime,vBreakTime+.045,uFormation);
          // Read surveyed vegetation per fragment, not interpolated between
          // sparse radial vertices. Clearing remains tied to actual uplift.
          if (uHasCover*inCover > .5) {
            float observed = texture2D(tCoverMask,clamp(coverUv+coverWarp,0.0,1.0)).g;
            float boundary = landFbm(vTerrainPos.xz*.024+31.7)-.5;
            observed = clamp(observed+boundary*.32*4.0*observed*(1.0-observed),0.0,.9);
            float vegetation = observed * smoothstep(.34,.78,normalize(vTerrainNormal).y) *
              (1.0-smoothstep(10.0,650.0,vEdificeHeight)) * smoothstep(10.0,35.0,vElev-uSeaLevel) *
              (1.0-calderaCoverClearing(vTerrainPos.xz,uCalderaCrater,uFormation))*(1.0-spatter);
            w.x += w.w;
            w.w = min(vegetation, max(0.0,w.x));
            w.x -= w.w;
          }
          float sandW = vExtra.x;
          vec2 shoreUV = (vTerrainPos.xz/(uShoreExtent*2.0)+.5)*(1.0-uShoreTexel)+uShoreTexel*.5;
          float distanceFromSea = 100000.0;
          float beachCoverage = 0.0;
          if(uHasOcean>.5 && uHasShore>.5) {
            distanceFromSea = texture2D(tShoreField,clamp(shoreUV,0.001,0.999)).a;
            vec2 edgeP = mat2(.8,-.6,.6,.8)*vTerrainPos.xz;
            float edgeShift = (landFbm(edgeP*.012+17.3)-.5)*48.0 +
              (landNoise(edgeP*.055-31.7)-.5)*12.0;
            beachCoverage = coastalSandCoverage(-distanceFromSea,normalize(vTerrainNormal).y,edgeShift)*uCoastSand;
            // Reclaim the vertex-baked sand, then evaluate its replacement
            // per pixel. Neither material border follows coarse mesh cells.
            w.x += sandW;
            sandW = beachCoverage*.85;
            w *= 1.0-sandW;
          }

          // fresh ash blanket, thickest near the edifice
          float deposit = uAsh * (0.16 + 0.5 * nearV);
          w.y += deposit * (w.x * 0.95 + w.w * 0.85 + sandW * 0.5);
          w.w *= 1.0 - uAsh * 0.85;
          // Vent heat removes snow locally, not over the entire upper cone.
          // Distant summit ridges should retain their thin windblown cover.
          float ventRange=vExtra.y/max(.001,uVentRadius)+.55*(macro3-.5)+.28*(macro2-.5);
          float snowMelt = clamp(uHeat, 0.0, 1.0) *
            (1.0 - smoothstep(.85,1.85,ventRange));
          w.z *= 1.0 - snowMelt;
          w.w *= 1.0 - heat * 0.9;
          sandW *= 1.0 - deposit * 0.8;

          // Compute coverage AFTER interpolation. Thresholding snow/slope at
          // vertices draws the triangles of the terrain into material borders.
          float snowFineFade = 1.0 - smoothstep(900.0, 3200.0, groundDistance);
          vec2 snowP = vTerrainPos.xz;
          float snowWeather = macro2;
          float hollow = smoothstep(0.12, 0.88, vShelter);
          // Snow clings to sheltered drainage lines below the regional
          // snowline; steep convex ribs shed it even near the summit.
          float shelter=hollow-.5;
          float scour=dot(projectionNormal.xz,vec2(.84,-.54));
          float snowAltitude = smoothstep(uSnowLine - 500.0, uSnowLine + 350.0,
            vElev+(snowWeather-.5)*205.+hollow*135.+shelter*260.-scour*95.);
          float snowSlope = smoothstep(.42,.89,projectionNormal.y);
          float pack = uSnowAmount * snowAltitude * (0.22 + 0.78 * snowSlope) *
            mix(0.52, 1.05, hollow);
          pack += (1.0 - pack) * smoothstep(uSnowLine + 200.0, uSnowLine + 1100.0, vElev) * 0.09 * uSnowAmount;
          // Thin cover exposes broken bedrock instead of optically averaging
          // white snow over every stone. This threshold is per pixel in world
          // space, never on the large triangles of the radial mesh.
          float snowStone = vfbm(snowP * 0.022 + 27.0) - 0.5;
          float driftEdge=snowStone*.48+(macro3-.5)*.24-scour*.094;
          pack = max(pack*.09,smoothstep(.25,.63,pack+driftEdge)*smoothstep(.015,.16,pack));
          pack *= step(0.005, uSnowAmount);
          float disturbed = smoothstep(8.0, 100.0, abs(vElev - vIce.y));
          pack *= mix(1.0, uSnowSettlement, disturbed);
          float hotMouth = smoothstep(0.0, 0.08, uMouthCleared) *
            (1.0 - smoothstep(1.22,1.89,ventRange));
          pack *= (1.0 - snowMelt) * (1.0 - hotMouth);
          pack = clamp(pack, 0.0, 0.96);
          vec2 meltUv=vTerrainPos.xz/uLavaHeatSpan;
          float flowMelt=uColumbia>.5 ? 0. : texture2D(tLavaHeatMap,clamp(meltUv+.5,0.0,1.0)).r*
            (1.-smoothstep(.47,.5,max(abs(meltUv.x),abs(meltUv.y))));
          // A cut through the pack doesn't close as soon as the lava cools.
          float thaw=flowMelt*(.76+.24*clamp(uLavaHeatStrength,0.,1.));
          pack*=1.-smoothstep(.08,.73,thaw*(1.+snowStone*.46));
          float dryTotal = max(1e-5, w.x + w.y + w.w + sandW);
          w.x = max(w.x, 0.001);
          dryTotal = w.x + w.y + w.w + sandW;
          float snowDryScale = (1.0 - pack) / dryTotal;
          w.x *= snowDryScale;
          w.y *= snowDryScale;
          w.w *= snowDryScale;
          sandW *= snowDryScale;
          w.z = pack;

          float total = w.x + w.y + w.z + w.w + sandW + 1e-5;
          w /= total;
          sandW /= total;

          // Height-blend the contact between snow and the rock photograph:
          // snow fills the stone's recesses before covering its raised chips.
          // Retain a wide transition and a thin dusting, not a binary mask.
          float oldPack = w.z;
          // A small continuous per-pixel breakup, not a threshold on vertex
          // weights: the latter traced the large triangles across snow/tundra.
          float contactDetail = vfbm(vTerrainPos.xz * 0.028 + 17.0) - 0.5;
          w.z = clamp(oldPack + contactDetail * 0.18 * oldPack * (1.0 - oldPack), 0.0, 1.0);
          float dryScale = (1.0 - w.z) / max(1e-5, 1.0 - oldPack);
          w.x *= dryScale;
          w.y *= dryScale;
          w.w *= dryScale;
          sandW *= dryScale;

          // Snow cover is never unbroken, but the breaks should follow the
          // rock structure instead of forming large random blotches. Keep a
          // fine, near-field edge fracture only.
          float snowBreak = 0.0;
          if (w.z > 0.005) {
            snowBreak = smoothstep(0.58, 0.90, vfbm(baseUv * 9.0 + warp * 2.0)) *
              (0.30 + 0.70 * snowFineFade);
          }
          float breakW = w.z * snowBreak * 0.16;
          w.z -= breakW;
          w.x += breakW;

          // The permanent lava edge follows the deposited sheet in world
          // space, not whole triangles of the coarser radial ground mesh.
          vec2 lavaUv=vTerrainPos.xz/uLavaFootprintSpan+.5;
          float lavaInside=step(0.0,lavaUv.x)*step(lavaUv.x,1.0)*
            step(0.0,lavaUv.y)*step(lavaUv.y,1.0);
          vec3 floodField=texture2D(tLavaFootprint,clamp(lavaUv,0.0,1.0)).rgb;
          float lavaStone=floodField.r*lavaInside;
          if(uColumbia>.5){
            vec3 ages=floodAges(floodField,basaltTime(uFormation));
            lavaStone=smoothstep(0.,.006,max(ages.x,max(ages.y,ages.z)));
          }
          // Basalt is permanent substrate, not a permanent ban on snow.
          w=lavaStoneSubstrate(w,lavaStone);
          sandW*=1.0-lavaStone;

          // Blend all dry contacts in world space after interpolation. Keep
          // snow's already-correct pack, contacts and coverage exactly intact.
          vec4 dry = softenDryMaterials(vec4(w.x,w.y,w.w,sandW),vTerrainPos.xz);
          w.x=dry.x;w.y=dry.y;w.w=dry.z;sandW=dry.w;

          // The CC0 maps are warm, dark and very differently exposed, so
          // they are used as luminance detail over an authored volcanic
          // palette instead of as absolute albedo. That is the difference
          // between "regolith" and "a sand pit".
          float lumRock = dot(rockPhoto, vec3(0.32, 0.5, 0.18)) * 112.0;
          lumRock = clamp(lumRock, 0.35, 1.95);
          float lumGrass = clamp(dot(cGrass, vec3(0.32, 0.5, 0.18)) * 8.5, 0.4, 1.6);
          float lumAsh = clamp(dot(cAsh, vec3(0.32, 0.5, 0.18)) * 3.1, 0.6, 1.5);
          float lumSnow = clamp(dot(cSnow, vec3(0.32, 0.5, 0.18)) * 2.6, 0.7, 1.3);
          float lumSand = clamp(dot(cSand, vec3(0.32, 0.5, 0.18)) * 3.2, 0.6, 1.4);

          // basalt -> weathered lava -> iron-stained scoria -> pale tuff
          vec3 rockCol = mix(vec3(0.011, 0.012, 0.014), vec3(0.068, 0.060, 0.054),
                             smoothstep(0.12, 0.86, macro));
          rockCol = mix(rockCol, vec3(0.112, 0.092, 0.077), smoothstep(0.50, 0.93, macro2) * 0.6);
          rockCol = mix(rockCol, vec3(0.225, 0.220, 0.212), smoothstep(0.62, 0.98, macro3) * 0.45);
          rockCol *= 0.62 + lumRock * 0.56;

          cRock = rockCol;

          // Bare ground and emplaced flows take the cooled-basalt photograph;
          // grass, ash, snow and sand keep their authored surfaces. The photo
          // is lifted into the same exposure range as the palette so it adds
          // real fracture colour instead of turning the ground black.
          float lavaGround = clamp(w.x + lavaStone, 0.0, 1.0);
          vec3 lavaCol = rockPhoto * vec3(3.0, 2.7, 2.4);
          lavaCol *= 0.86 + lumRock * 0.18;
          lavaCol *= mix(1.0, cLavaAO, 0.55);
          // Landscape-scale weathering is independent of the photo's tiles.
          float lavaWeather = landFbm(vTerrainPos.xz*.0008+warp*2.0+71.3);
          lavaCol *= mix(vec3(.64,.70,.78),vec3(1.28,1.12,.92),lavaWeather);
          lavaCol = mix(lavaCol, rockCol, mix(.26,.55,smoothstep(500.0,6000.0,groundDistance)));
          cRock = mix(rockCol, lavaCol, lavaGround);

          // pale grey tephra, with a faint warm cast from local oxidation
          cAsh = vec3(0.198, 0.190, 0.178) * (0.82 + lumAsh * 0.32);
          // wind-packed snow: drift and sastrugi shading keep it from being
          // a flat white cut-out
          float snowDrift = w.z > 0.005 ? vfbm(baseUv * 1.8 + vec2(13.2, 4.7)) : 0.0;
          float snowGrain = w.z > 0.005 ? vnoise(vTerrainPos.xz * 1.7) : 0.0;
          // Deep pack reads bright and neutral; thin, wind-scoured snow lets
          // the cold blue-grey ground through instead of staying flat white.
          vec3 snowThin = vec3(0.60, 0.66, 0.76);
          vec3 snowDeep = vec3(0.92, 0.95, 1.0);
          cSnow = mix(snowThin, snowDeep, clamp(w.z * 1.7, 0.0, 1.0)) *
                  (0.88 + lumSnow * 0.2) * (0.9 + snowDrift * 0.18) *
                  (0.97 + snowGrain * 0.06);
          float dirtySnow=clamp((.23+macro3*.62+snowStone*.24)*deposit+
            .67*thaw+.35*snowMelt,0.,.76);
          cSnow=mix(cSnow,vec3(.18,.165,.15)*(.79+.42*snowDrift),dirtySnow);
          cSnow*=mix(vec3(.82,.9,.99),vec3(1.),smoothstep(.12,.75,w.z));
          // alpine tundra reads dark olive, not khaki
          cGrass = vec3(0.060, 0.100, 0.032) * (0.7 + lumGrass * 0.55);
          // A real forest-floor photograph is visible at walking distance;
          // farther away it blends toward a canopy/understory colour.
          vec2 floorUv = baseUv * 575.0 + warp * 2.0;
          vec3 canopy = mix(vec3(0.035, 0.075, 0.026), vec3(0.085, 0.14, 0.045), macro2);
          vec3 forestFloor = canopy;
          if (forestCover > 0.005 && groundDistance < 900.0) {
            vec3 litterA = texture2D(tForestFloor, floorUv).rgb;
            vec3 litterB = texture2D(tForestFloor, turn * floorUv * 0.73 + 0.37).rgb;
            vec3 litter = mix(litterA, litterB, 0.38) * vec3(0.48, 0.58, 0.40);
            forestFloor = mix(litter, canopy, 0.2 + 0.8 * smoothstep(100.0, 900.0, groundDistance));
          }
          cGrass = mix(cGrass, forestFloor, forestCover);
          cSand = vec3(0.310, 0.296, 0.268) * (0.86 + lumSand * 0.26);

          // Alternating benches are tempting here but at this scale a sine
          // band reads as moiré, so the layering comes from macro noise only.
          vec3 col =
            cRock * w.x * 1.04 +
            cAsh * w.y * 0.96 +
            cSnow * w.z * 1.0 +
            cGrass * w.w +
            cSand * sandW;
          float livingForest = forestCover * smoothstep(0.0, 0.65, w.w) *
            (1.0 - clamp(w.z * 1.5 + uAsh * 0.7 + heat, 0.0, 1.0));
          col = mix(col, forestFloor, livingForest * 0.86);

          vec3 lavaStain = vec3(0.09, 0.045, 0.03);
          col = mix(col, lavaStain, heat * 0.12);

          // Weathered lava flows and scree drape the cone in dark bands, and
          // bare rock breaks through the snow/tundra on steep ground. This is
          // what stops the edifice reading as a smooth sand pile.
          float flow = smoothstep(0.3, 0.72, macro2 * 0.55 + macro3 * 0.65);
          float irregularDistance = vExtra.y + (vnoise(baseUv * 1.8 + 41.0) - 0.5) * 1.8;
          float coneMask = smoothstep(6.5, 0.4, irregularDistance) * (1.0 - w.z) * uFormation;
          col = mix(col, col * 0.62 + vec3(0.014, 0.013, 0.012), flow * coneMask * 0.16);
          float outcrop = smoothstep(0.62, 0.92, macro3) * smoothstep(0.2, 0.55, vSlope);
          col *= 1.0 - outcrop * 0.26;

          // Ground patchwork. A single uniform tone across a whole basin is
          // the strongest tell that terrain is procedural: real volcanic
          // ground is a quilt of old lava, oxidised scoria, tephra fans and
          // surviving tundra. Two large-scale fields break the plain up
          // without reintroducing tiling.
          float patchA = landFbm(vTerrainPos.xz * 0.002 + 5.0);
          float patchB = landFbm(vTerrainPos.xz * 0.0042 + 9.0);
          float oldLava = smoothstep(0.52, 0.88, patchA) * (1.0 - forestCover * w.w);
          float scoria = smoothstep(0.6, 0.94, patchB) * (1.0 - forestCover * w.w);
          col = mix(col, col * vec3(0.52, 0.52, 0.56) + vec3(0.004), oldLava * 0.42);
          col = mix(col, col * vec3(1.22, 1.02, 0.86), scoria * 0.3);

          // large-scale patchiness + fine grain so big slopes never look flat
          float terrainVariation = (0.8 + macro * 0.4 + (macro2 - 0.5) * 0.22) *
            (0.88 + (macro3 - 0.5) * 0.24) * (0.92 + grain * 0.15);
          col *= mix(terrainVariation, 1.0, livingForest * 0.8);

          // steep faces shed debris and read darker; plateaus catch ash and dust.
          // Snow is exempt from the strongest rock darkening: shaded snow stays
          // blue-grey, not charcoal, and sunlit pack stays bright.
          float slopeShade = mix(0.5, 1.16, smoothstep(0.2, 0.8, vSlope));
          float snowShade = mix(0.80, 1.10, smoothstep(0.28, 0.84, vSlope));
          col *= mix(slopeShade, snowShade, clamp(w.z * 1.2, 0.0, 1.0));
          // At survey scale individual tree shadows are sub-pixel. Apply an
          // aggregate canopy occlusion only over surviving mapped forest.
          float distantCanopy = smoothstep(200.0, 1100.0, groundDistance);
          col *= mix(1.0, 0.24 + macro2 * 0.12, livingForest * distantCanopy);
          // Damp foreshore and sediment at the ocean's landward edge.
          // The broad elevation fade avoids a hard, perfectly level stripe.
          float coastHeight = vElev - uSeaLevel;
          float beach = beachCoverage * (1.0-w.z) * (1.0-lavaStone);
          float coastWet = 0.0;
          if (uHasOcean > .5 && uHasShore > .5 && coastHeight < 18.0) {
            float wash = max(0.0,sin(distanceFromSea*.075+uShoreTime*1.15));
            coastWet = (1.0-smoothstep(0.15,1.4+wash*1.8,coastHeight)) *
              smoothstep(-8.0,-1.0,coastHeight) * uHasOcean * (1.0-w.z);
          }
          vec3 beachColor = mix(vec3(.17,.155,.13),vec3(.30,.27,.21),macro2) * (0.72+lumSand*.38);
          col = mix(col,beachColor,beach*.65);
          col *= 1.0-coastWet*.38;
          // The existing Denali valley surface IS the glacier in the DEM.
          // Reveal weathered ice only on its mapped footprint; moraine strips
          // classified as bare ground stay rock, and upper firn stays snow.
          if (ablationIce > 0.001) {
            float iceGrain = vnoise(vTerrainPos.xz * 0.085);
            float iceJoint = iceJointField(vTerrainPos.xz * vec2(0.012, 0.028));
            float iceCrack = (1.0 - smoothstep(0.01, 0.055 + fwidth(iceJoint), iceJoint)) *
              (1.0 - smoothstep(0.6, 0.98, vSlope));
            vec3 oldIce = mix(vec3(0.14, 0.20, 0.22), vec3(0.27, 0.34, 0.36), iceGrain);
            oldIce *= 1.0 - iceCrack * 0.55;
            col = mix(col, oldIce, ablationIce * 0.88);
          }

          // col already contains the sampled albedo; assigning (not
          // multiplying) avoids applying the rock map twice, which was
          // crushing every surface into muddy grey.
          // Deep vent walls occlude skylight even under overhead sun.
          float throat = smoothstep(20.0,225.0,vVentDepth)*smoothstep(.40,.59,uFormation);
          if (vVentDepth<0.) {
            float pit=smoothstep(8.,78.,-vVentDepth)*smoothstep(.012,.094,uFormation);
            throat=pit;
            float shell=vfbm(vTerrainPos.xz*.12+uShoreTime*.045);
            float cracks=1.-smoothstep(.006,.052,abs(shell-.47));
            totalEmissiveRadiance+=vec3(6.8,.68,.018)*pit*(.05+cracks+.3*smoothstep(.56,.76,shell))*
              smoothstep(.065,.12,uFormation)*(1.-smoothstep(.78,.99,uFormation));
          }
          if (uKenya>.5) {
            // Dry grasses dominate the terraces. Broken green scrub follows
            // the moister drainage and mapped woodland; scarps expose tuff.
            float shrubs=landFbm(vTerrainPos.xz*.039+19.0);
            float tuft=vnoise(vTerrainPos.xz*.18+31.0);
            float district=landFbm(vTerrainPos.xz*vec2(.00052,.00031)+12.8);
            float swale=landFbm(vTerrainPos.xz*vec2(.0031,.0015)+district*2.3);
            float moisture=district*.52+swale*.31+shrubs*.13+tuft*.04+
              (hollow-.5)*.32+livingForest*.36+smoothstep(2050.,2460.,vElev)*.09;
            float brush=smoothstep(.561,.624,moisture);
            float terrace=smoothstep(.82,.982,projectionNormal.y+(shrubs-.5)*.085);
            vec3 straw=mix(vec3(.31,.181,.091),vec3(.56,.418,.214),
              smoothstep(.29,.68,swale*.68+macro2*.32))*(.62+grain*.44+tuft*.31);
            vec3 savanna=mix(straw,mix(vec3(.105,.122,.049),vec3(.029,.059,.024),
              smoothstep(.59,.73,moisture))*(.49+shrubs*.62+tuft*.45),brush);
            float beds=vElev+swale*26.+shrubs*5.2;
            float band=landNoise(vec2(beds*.105,district*4.))*.32+macro3*.36+shrubs*.32;
            vec3 tuff=mix(vec3(.071,.055,.043),vec3(.33,.22,.131),band);
            vec3 ground=mix(tuff*(.32+shrubs*.45+grain*.38+rockPhoto.r*2.3),savanna,terrace)*terrainVariation;
            col=mix(col,ground,.93*(1.0-lavaStone)*(1.0-livingForest*.91)*(1.0-w.z)*(1.0-w.y));
          }
          col = mix(col,cRock*vec3(1.26,1.04,.89),spatter);
          col *= 1.0-.89*vRift.y*spatter;
          if (vCoast.x<0.) {
            float wetSand=1.-smoothstep(.1,1.6,vCoast.y);
            vec3 sediment=mix(vec3(.26,.206,.128),vec3(.073,.066,.044),wetSand);
            col=mix(col,sediment*(.6+lumSand*.52+grain*.32),
              smoothstep(.04,.82,-vCoast.x+(macro2-.5)*.32)*.9);
          }
          // Fade the pre-eruption sky horizon on newly constructed ground.
          float siteAO=min(.58,vSiteLight.x*1.7)*(1.-smoothstep(12.,180.,vEdificeHeight));
          col*=1.-siteAO-.13*smoothstep(.55,.96,hollow);
          #if NUM_DIR_LIGHTS > 0
            vec3 lightDir=directionalLights[0].direction;
            float aspect=dot(mat3(viewMatrix)*projectionNormal,lightDir);
            float flatLight=dot(viewMatrix[1].xyz,lightDir);
            float lee=smoothstep(.0,.46,flatLight-aspect);
            col*=1.-lee*.28;
          #endif
          ${COLUMBIA_SURFACE}
          diffuseColor.rgb = col * (1.0-.96*throat);
          // Emission lies on the cut itself, beneath the spatter jets.
          float clock = uRiftTime<0.0 ? uFormation : uRiftTime;
          float molten = step(.1,vRift.z)*smoothstep(vRift.z,vRift.z+.025,clock)*
            (1.0-smoothstep(vRift.w-.02,vRift.w+.025,clock));
          if (molten>0. && uHasOcean>.5 && coastHeight < -20.) {
            // Exposed melt is confined to narrow seams in rapidly chilled
            // crust. Use the deformed wall position, not a floating sheet.
            vec2 skinUv=vTerrainPos.xz*.19+vTerrainPos.y*vec2(.09,.13);
            float shell=vfbm(skinUv+vnoise(skinUv*.36+uShoreTime*.026));
            float seam=1.-smoothstep(.003,.035,abs(shell-.49));
            molten*=seam*seam*smoothstep(.78,1.,vRift.y)*1.6;
          }
          totalEmissiveRadiance += vec3(4.2,.42,.012)*molten*
            smoothstep(.64,1.05,vRift.y+contactDetail*.35);
          `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
          // Both photographic layers use their matching normal samples and
          // actual projected UV frames, including rotation and face direction.
          {
            vec3 smoothGround = normalize(vTerrainNormal);
            // Do not expose coarse mesh faces as square/triangular albedo
            // blocks. Sharpness comes from the DEM and the fracture normals.
            vec3 geometric = smoothGround;
            ${ROCK_NORMAL_GLSL}
            // The displacement layer supplies a second, coarser relief pass so
            // lava is not only a normal-mapped colour wash. Restrict it to the
            // near ground to avoid shimmering at survey distance.
            float lavaRelief = lavaGround * (1.0 - smoothstep(260.0, 1800.0, groundDistance));
            if (lavaRelief > 0.01) {
              vec2 bumpUv = tn.y >= tn.x && tn.y >= tn.z ? triUvY :
                (tn.x >= tn.z ? triUvX : triUvZ);
              vec2 bumpTexel = vec2(1.0 / 1024.0);
              float h0 = rockSample(tLavaPacked, bumpUv).b;
              float hx = rockSample(tLavaPacked, bumpUv + vec2(bumpTexel.x, 0.0)).b;
              float hy = rockSample(tLavaPacked, bumpUv + vec2(0.0, bumpTexel.y)).b;
              vec3 bumpSample = normalize(vec3((h0 - hx) * 7.0, (h0 - hy) * 7.0, 1.0));
              vec3 bumpWorld = projectedRockNormal(bumpSample * 0.5 + 0.5, bumpUv, geometric, vTerrainPos, vec2(1.0));
              rockN = normalize(mix(rockN, bumpWorld, lavaRelief * 0.24));
            }
            float exposedRock = clamp(w.x + w.y * 0.35, 0.0, 1.0);
            if(uColumbia>.5){
              exposedRock=max(exposedRock,smoothstep(280.,700.,vElev));
              vec3 face=cross(dFdx(vTerrainPos),dFdy(vTerrainPos));
              face/=max(length(face),.0001);
              geometric=normalize(mix(geometric,face,.48*smoothstep(.68,.83,uFormation)));
            }
            normal = normalize(mat3(viewMatrix) * normalize(mix(geometric, rockN, exposedRock)));
            float sandRelief = max(beach,sandW) * (1.0-smoothstep(350.0,1500.0,groundDistance));
            if(sandRelief>.01) {
              vec3 sandN = terrainPhotoNormal(tSandNormal,vTerrainPos,18.0,tn,geometric,vec2(.28));
              normal = normalize(mix(normal,mat3(viewMatrix)*sandN,sandRelief));
            }
            if (livingForest > 0.005 && groundDistance < 900.0) {
              vec3 floorN = texture2D(tForestNormal, floorUv).xyz * 2.0 - 1.0;
              floorN.xy *= 0.45;
              normal = normalize(mix(normal, normalize(tbn * floorN),
                livingForest * (1.0 - smoothstep(100.0, 900.0, groundDistance))));
            }

             // Wind-drifted snow relief. Near the camera the pack gets a real
            // normal perturbation so sastrugi and drift edges catch the low
            // sun; far away it fades to avoid shimmer.
            float snowRelief = clamp(w.z, 0.0, 1.0) *
              (1.0 - smoothstep(500.0, 2600.0, groundDistance));
            if (snowRelief > 0.01) {
              vec2 sp = mat2(.84,.54,-.54,.84)*vTerrainPos.xz*vec2(.32,.83);
              float e = 1.8;
              float h0 = vnoise(sp * 0.19) * 0.65 + vnoise(sp * 0.55) * 0.35;
              float hx = vnoise((sp + vec2(e, 0.0)) * 0.19) * 0.65 + vnoise((sp + vec2(e, 0.0)) * 0.55) * 0.35;
              float hz = vnoise((sp + vec2(0.0, e)) * 0.19) * 0.65 + vnoise((sp + vec2(0.0, e)) * 0.55) * 0.35;
              vec2 grad=mat2(.84,-.54,.54,.84)*(vec2(hx-h0,hz-h0)*vec2(.32,.83));
              vec3 bumpV=mat3(viewMatrix)*vec3(grad.x,0.,grad.y);
              normal=normalize(normal-bumpV*snowRelief*.81);
            }
          }`,
        )
        .replace(
          '#include <lights_fragment_begin>',
          THREE.ShaderChunk.lights_fragment_begin.replace(
            'getDirectionalLightInfo( directionalLight, directLight );',
            `getDirectionalLightInfo( directionalLight, directLight );
            #if UNROLLED_LOOP_INDEX == 0
              directLight.color *= 1.0 - vSiteLight.y*.94;
            #endif`,
          ),
        )
        .replace(
          '#include <fog_fragment>',
          `#include <fog_fragment>
          #ifdef USE_FOG
            if(uColumbia>.5)gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,smoothstep(34600.,43500.,length(vTerrainPos.xz)));
          #endif`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          // Snow and ice carry a sheen; bare rock stays matte. One material,
          // per-texel roughness from the baked splat weights.
          roughnessFactor = mix(roughnessFactor, 0.85, clamp(w.z * 1.15, 0.0, 1.0));
          roughnessFactor = mix(roughnessFactor, 0.86, clamp(w.y * 0.9, 0.0, 1.0));
          roughnessFactor = mix(roughnessFactor, mix(0.82, 0.97, cLavaRough), lavaGround * 0.8);
          roughnessFactor = mix(roughnessFactor,0.24,coastWet*.85);
          roughnessFactor = mix(roughnessFactor, 0.64, ablationIce);`,
        )
    }

    this.mesh = new THREE.Mesh(this.geometry, this.material)
    this.mesh.castShadow = true
    this.coastDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
    this.coastDepth.onBeforeCompile = shader => {
      shader.uniforms.uCoastReady = this.coastReadyUniform
      shader.uniforms.uCoastSea = this.coastSeaUniform
      // Match the incised ground in the directional shadow pass. An
      // undisplaced depth pass leaves straight dark cuts across the river.
      const terrain=this
      Object.assign(shader.uniforms,{
        uColumbia:this.regionalSite, uRegionalDeposit:this.regionalDeposit,
        tIceHistory:{value:this.iceHistory},
        tMissoula:{value:this.missoula},
        uFormation:this.formationClock, uRiftTime:this.riftClock,
        tCoverMask:{get value(){return terrain.regionalSite.value ? terrain.geography : null}},
        tLavaFootprint:{get value(){return terrain.regionalSite.value ? terrain.floodMap : null}},
        tLavaHeatMap:{get value(){return terrain.regionalSite.value ? terrain.fractures : null}},
      })
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          ${COLUMBIA_CLOCK}
          uniform sampler2D tCoverMask,tLavaFootprint,tIceHistory,tMissoula;
          uniform float uFormation;
          attribute vec2 aCoast;
          varying vec4 vCoastDepth;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${COLUMBIA_RELIEF}
          vCoastDepth=vec4(position.xz,aCoast.x,aCoast.x>.5?aCoast.y:position.y);`)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vCoastDepth;\nuniform float uCoastReady,uCoastSea;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          if(uCoastReady>.5) {
            bool inside=length(vCoastDepth.xy)<${COAST_RADIUS.toFixed(1)} && abs(vCoastDepth.w-uCoastSea)<${COAST_BAND.toFixed(1)};
            if((vCoastDepth.z<.5 && inside)||(vCoastDepth.z>.5 && !inside)) discard;
          }`)
    }
    this.mesh.customDepthMaterial = this.coastDepth
    this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
  }

  packSite() {
    return {
      geometry:packGeometry(this.geometry), cover:this.coverMask.image.data,
      vent:this.ventCut && {data:this.ventCut.data,extent:this.ventCut.extent},
      volY:this.volY, distK:this.distK, rockBoundary:this.rockBoundary, rockRefuge:this.rockRefuge,
      rockDistance:this.rockDistance, edifice:Uint32Array.from(this.edifice),
      formKeys:this.formKeys, frames:this.frames, sections:this.riftSections && packSections(this.riftSections), riftBlockY:this.riftBlockY,
      splat0:this.splat0, splat1:this.splat1, extra0:this.extra0, extra1:this.extra1,
      shelter0:this.shelter0, shelter1:this.shelter1, shelter:this.shelter,
      surface:this.forestSurfaceData, walls:this.walls?.pack(), lakeField:this.lakeField,
      lake:this.lakeDetail && packGeometry(this.lakeDetail.geometry),
    }
  }

  build(env: EnvironmentDef, type: VolcanoType, params: Params, site?:ReturnType<Terrain['packSite']>) {
    this.light.setSite(env.id)
    this.setCoastReady(false)
    this.lavaRock.fill(0)
    const regional=env.id==='columbia'
    this.regionalSite.value=regional ? 1 : 0
    this.formationClock.value=0
    this.regionalDeposit.value=0
    this.riftClock.value=-1
    this.lavaFootprint.clear(regional ? 28000 : type.profile.radius * (type.id === 'fissure' ? 2 : 1.1))
    if(this.uniforms.uColumbia){
      this.uniforms.tLavaFootprint.value=regional ? this.floodMap : this.lavaFootprint.texture
      this.uniforms.tLavaHeatMap.value=regional ? this.fractures : this.lavaHeatMap.texture
    }
    this.lavaHeatMap.clear(Math.min(WORLD_RADIUS,Math.max(7500,type.profile.radius*2.5)))
    if(this.uniforms.uLavaHeatSpan) this.uniforms.uLavaHeatSpan.value=this.lavaHeatMap.half*2
    this.setLavaHeat(0)
    if (this.uniforms.uLavaFootprintSpan) this.uniforms.uLavaFootprintSpan.value = this.lavaFootprint.half * 2
    this.blastDamage = 0
    this.revisionCount++
    this.blastField = null
    this.walls?.dispose()
    this.walls=undefined
    this.clearLakeDetail()
    this.env = env
    this.coastSeaUniform.value = env.seaLevel
    this.type = type
    this.params = params
    const rotation = craterRotation(env, type)
    this.ventCut = site?.vent ? ventFromSamples(site.vent.data,site.vent.extent,rotation) : type.id === 'strato'
      ? makeVentExcavation(type.profile.crater, (x, z) => terrainHeight(env, type, params, x, z), rotation)
      : null
    const rv = type.profile.radius
    this.grid = null
    this.gridRow = 0
    this.gridDamage = 0
    const tile = getLandCoverTile(env.id)
    const mask = site?.cover ?? surfaceCoverPixels(tile?.data ?? new Uint8Array([0]))
    this.coverMask.dispose()
    this.coverMask = new THREE.DataTexture(mask, tile?.width ?? 1, tile?.height ?? 1, THREE.RGBAFormat)
    this.coverMask.magFilter = THREE.LinearFilter
    this.coverMask.minFilter = THREE.LinearMipmapLinearFilter
    this.coverMask.generateMipmaps = true
    this.coverMask.needsUpdate = true
    this.coverSpan = tile?.span ?? 1
    this.hasCoverMask = !!tile
    this.geometry.getAttribute('aBaseHeight').needsUpdate = true
    if (this.uniforms.uSeaLevel) {
      this.uniforms.uSeaLevel.value = env.seaLevel
      this.uniforms.uHasOcean.value = env.water ? 1 : 0
      this.uniforms.uKenya.value = env.id==='rift' ? 1 : 0
      this.uniforms.uCoastSand.value = env.sand
    }
    if (this.uniforms.uVentRadius) this.uniforms.uVentRadius.value = type.profile.crater / 1000
    if (this.uniforms.uSnowLine) this.uniforms.uSnowLine.value = params.snowLine
    if (this.uniforms.uSnowAmount) this.uniforms.uSnowAmount.value = env.snow
    if (this.uniforms.uMouthCleared) this.uniforms.uMouthCleared.value = 0
    if (this.uniforms.tCoverMask) {
      this.uniforms.tCoverMask.value = regional ? this.geography : this.coverMask
      this.uniforms.uCoverSpan.value = this.coverSpan
      this.uniforms.uCoverTexel.value.set(1 / this.coverMask.image.width, 1 / this.coverMask.image.height)
      this.uniforms.uHasCover.value = this.hasCoverMask ? 1 : 0
    }

    this.normalRow=1
    this.lastForestProgress=-1
    this.progSlicing=false
    this.splatCursor=-1
    this.ventHeights?.dispose()
    this.ventHeights=undefined
    if(type.id==='submarine'){
      const rows=Math.ceil(terrainRingIndex(2200))+2
      this.ventHeights=new THREE.DataTexture(new Float32Array(rows*SEGMENTS),SEGMENTS,rows,THREE.RedFormat,THREE.FloatType)
    }
    this.progress = this.snowProgress = this.lastSnowWrite = 0
    if (this.uniforms.uFormation) this.uniforms.uFormation.value = 0
    if (this.uniforms.uCalderaCrater) this.uniforms.uCalderaCrater.value =
      type.id==='caldera' ? type.profile.crater : 0
    if (site) {
      const {geometry,cover,vent,surface,edifice,walls,lake,lakeField,sections,...fields}=site
      Object.assign(this,fields)
      this.riftSections=sections && unpackSections(sections)
      const previous=this.geometry
      this.geometry=this.mesh.geometry=unpackGeometry(geometry)
      this.geometry.boundingSphere=previous.boundingSphere
      previous.dispose()
      this.positions=this.geometry.attributes.position.array as Float32Array
      this.baseY=this.geometry.attributes.aBaseHeight.array as Float32Array
      this.edifice=Array.from(edifice)
      this.forestSurfaceData.set(surface)
      this.splatW=0
      this.forestSurfaceTexture.clearUpdateRanges()
      this.forestFullUpload=true
      this.forestSurfaceTexture.needsUpdate=true
      if (this.uniforms.uSnowSettlement) this.uniforms.uSnowSettlement.value=0
      if (walls && this.riftSections) this.walls=new RiftWalls(this.mesh,this.riftSections,env.id,walls)
      if (lake) {
        this.lakeDetail=new THREE.Mesh(unpackGeometry(lake),this.material)
        this.lakeDetail.castShadow=this.lakeDetail.receiveShadow=true
        this.lakeDetail.customDepthMaterial=this.mesh.customDepthMaterial
        this.mesh.add(this.lakeDetail)
      }
      if (lakeField) this.bindLake(lakeField)
      this.built=true
      return
    }
    const forest = this.geometry.getAttribute('aForest') as THREE.BufferAttribute
    const vents = this.geometry.getAttribute('aVentDepth') as THREE.BufferAttribute
    const rift = this.geometry.getAttribute('aRift') as THREE.BufferAttribute
    const breaks = this.geometry.getAttribute('aBreakTime') as THREE.BufferAttribute
    this.riftSections=type.id==='fissure' && !regional ? new Array(VERT_COUNT) : undefined
    this.riftBlockY=type.id==='fissure' && !regional ? new Float32Array(VERT_COUNT) : undefined
    const corrections = new Float32Array(VERT_COUNT)
    for (let i = 0; i < VERT_COUNT; i++) {
      const x = this.xs[i]
      const z = this.zs[i]
      this.baseY[i] = baseHeight(env, x, z, rv)
      corrections[i] = summitGroundCorrection(env, type, x, z)
      vents.setX(i,type.id==='caldera' ? calderaVentDepth(type.profile.crater,x,z)
        : type.id==='submarine' ? -Math.max(0,submarineVent(x,z)) : 0)
      const section=this.riftSections ? fissureSection(x,z,env.id) : undefined
      if (this.riftSections && this.riftBlockY) {
        this.riftSections[i]=section
        this.riftBlockY[i]=riftBlock(x,z,env.id)
        this.volY[i]=this.riftBlockY[i]+(section ? riftRelief(section,1) : 0)
      } else this.volY[i] = regional ? 0 : volcanoHeight(type, params, x, z, 1, rotation) + corrections[i]
      breaks.setX(i,section?.onset??0)
      rift.setXYZW(i,section?.apron??0,section?.cut??0,section?.opening??0,section?.end??0)
      this.distK[i] = Math.hypot(x, z) / 1000
      this.rockDistance[i] = type.id === 'fissure'
        ? Math.hypot(x - fissureTrace(z,env.id), Math.max(0, Math.abs(z) - rv * 1.5)) / rv
        : Math.hypot(x, z) / rv
      const cover = landCoverAt(env.id, x, z)
      forest.setX(i, cover === 10 || cover === 95 ? 1 : 0)
    }
    forest.needsUpdate = true
    vents.needsUpdate = true
    rift.needsUpdate = true
    breaks.needsUpdate = true

    // Only vertices inside the edifice footprint change during formation.
    // Skipping the rest cuts the keyframe cost by two thirds.
    const reach = rv * 1.5
    this.edifice = []
    for (let i = 0; !regional && i < VERT_COUNT; i++) {
      if (type.id === 'fissure'
        ? Math.abs(this.zs[i])<3900 && Math.abs(this.xs[i])<(env.id==='fault' ? 3800 : 2100)
        : Math.hypot(this.xs[i], this.zs[i]) < reach) this.edifice.push(i)
    }

    // Interpolating a handful of whole-edifice frames opened entire cracks
    // at once. Evaluate the moving front at each vertex's own arrival time.
    this.formKeys = type.id==='fissure' ? [] : formationKeyframes(type.id)
    this.frames = this.formKeys.map(() => new Float32Array(VERT_COUNT))
    for (let k = 0; k < this.formKeys.length; k++) {
      const p = this.formKeys[k]
      const frame = this.frames[k]
      for (const i of this.edifice) {
        // formationHeight is a height *above the local base*; applyProgress adds
        // baseY back. Never subtract the absolute base here or the whole edifice
        // region sinks by baseY (the circular depression bug).
        frame[i] = formationHeight(type, params, this.xs[i], this.zs[i], p, rotation, this.volY[i] - corrections[i]) +
          corrections[i] * smoothstep(0, 0.8, p)
      }
    }

    // Bake surface cover on the bare site and on the finished edifice. The
    // live weights are interpolated, so a snow ring never appears where the
    // cone is going to be before it is actually there.
    // Curvature is a property of the finished surface; bake it before either
    // splat pass so both the bare site and the edifice share it.
    this.applyProgress(1)
    this.computeShelter()
    this.shelter1.set(this.shelter)
    this.bakeSplat(1, this.splat1, this.extra1)
    this.applyProgress(0)
    this.computeShelter()
    this.shelter0.set(this.shelter)
    this.bakeSplat(0, this.splat0, this.extra0)
    this.writeSplat(0)
    // A site switch and the first streamed frame can share one render.
    // Keep the new horizon in the upload even when a band is queued next.
    for (const key of ['position','normal']) {
      const attr=this.geometry.getAttribute(key) as THREE.BufferAttribute
      attr.clearUpdateRanges()
      attr.addUpdateRange(0,attr.array.length)
    }
    if (this.riftSections) this.walls=new RiftWalls(this.mesh,this.riftSections,env.id)
    this.built = true
  }

  /** Height of the edifice part at progress p, interpolated between keys. */
  private frameHeight(i: number, p: number) {
    if (this.riftSections && this.riftBlockY) {
      const section=this.riftSections[i]
      return this.riftBlockY[i]*smoothstep(.015,.24,p)+(section ? riftRelief(section,p) : 0)
    }
    const keys = this.formKeys
    const progress = clamp(p, 0, 1)
    let k = 0
    while (k < keys.length - 2 && progress > keys[k + 1]) k++
    const f = (progress - keys[k]) / (keys[k + 1] - keys[k])
    const a = this.frames[k]
    const b = this.frames[k + 1]
    if (!a) return this.volY[i] * p
    // Monotone cubic Hermite interpolation preserves the shape of each
    // construction stage without stopping the entire mountain at each key.
    const interval = keys[k + 1] - keys[k]
    const slope = (b[i] - a[i]) / interval
    const before = k > 0 ? (a[i] - this.frames[k - 1][i]) / (keys[k] - keys[k - 1]) : slope
    const after = k + 2 < keys.length
      ? (this.frames[k + 2][i] - b[i]) / (keys[k + 2] - keys[k + 1])
      : slope
    return monotoneHermite(a[i], b[i], before, after, interval, f)
  }

  private applyProgress(p: number) {
    const pos = this.positions
    for (let i = 0; i < VERT_COUNT; i++) {
      pos[i * 3] = this.xs[i]
      pos[i * 3 + 1] = this.baseY[i] + this.frameHeight(i, p) + this.skirt[i]
      pos[i * 3 + 2] = this.zs[i]
    }
    this.geometry.attributes.position.needsUpdate = true
    this.geometry.computeVertexNormals()
  }

  private splatCursor = -1
  private splatSnow = 0

  /**
   * Write surface cover. With a budget the vertex loop is consumed across
   * frames (formation slices it like the height loop); without one it applies
   * in a single synchronous pass.
   */
  writeSplat(p: number, budgetMs = 0) {
    if (budgetMs <= 0) {
      this.splatCursor = -1
      this.splatSnow = this.snowProgress
      this.splatRange(0, VERT_COUNT, p)
      this.finishSplat(p)
      return
    }
    if (this.splatCursor < 0) {
      if (Math.abs(p - this.splatW) <= 0.05 && p < 1) return
      this.splatCursor = 0
      this.splatSnow = this.snowProgress
    }
    const deadline = performance.now() + budgetMs
    const from = this.splatCursor
    let i = from
    while (i < VERT_COUNT) {
      const end = Math.min(VERT_COUNT, i + 2048)
      this.splatRange(i, end, p, this.splatSnow)
      i = end
      if ((i & 8191) === 0 && performance.now() > deadline) break
    }
    this.splatCursor = i >= VERT_COUNT ? -1 : i
    if (this.splatCursor < 0) this.finishSplat(p)
  }

  private finishSplat(p: number) {
    const splat = this.geometry.attributes.aSplat as THREE.BufferAttribute
    const extra = this.geometry.attributes.aExtra as THREE.BufferAttribute
    const shelter = this.geometry.getAttribute('aShelter') as THREE.BufferAttribute
    splat.needsUpdate = true
    extra.needsUpdate = true
    shelter.needsUpdate = true
    this.splatW = p
    this.forestSurfaceTexture.clearUpdateRanges()
    this.forestFullUpload = true
    this.forestSurfaceTexture.needsUpdate = true
  }

  private splatRange(from: number, to: number, p: number, settlement=this.snowProgress) {
    if (this.uniforms.uSnowSettlement) this.uniforms.uSnowSettlement.value = this.snowProgress
    const splat = this.geometry.attributes.aSplat as THREE.BufferAttribute
    const extra = this.geometry.attributes.aExtra as THREE.BufferAttribute
    const sArr = splat.array as Float32Array
    const eArr = extra.array as Float32Array
    const shelter = this.geometry.getAttribute('aShelter') as THREE.BufferAttribute
    const rift = this.type?.id==='fissure' ? this.geometry.getAttribute('aRift') : null
    // Rock and ash change during growth; snow on newly disturbed ground is
    // withheld until formation has completed. Existing snow elsewhere stays.
    const w = smoothstep(0.16, 0.92, p)
    for (let i = from; i < to; i++) {
      const distance = this.rockDistance[i]
      const influence = formationRockCover(1, this.volY[i], distance, this.rockBoundary[i], this.rockRefuge[i])
      // The inner wall crosses the old ground level. Ash still covers it
      // where net displacement is zero, just like the rest of the collapse.
      const onset=this.riftSections?.[i]?.onset??0
      const clearing = rift ? rift.getX(i)*smoothstep(onset,onset+.045,p)
        : this.type?.id==='caldera' ? calderaClearing(this.type.profile.crater,this.xs[i],this.zs[i],p) : 0
      const localW = w * (rift ? clearing : Math.max(influence,clearing))
      shelter.setX(i, this.shelter0[i] + (this.shelter1[i] - this.shelter0[i]) * localW)
      for (let c = 0; c < 4; c++) {
        sArr[i * 4 + c] = this.splat0[i * 4 + c] + (this.splat1[i * 4 + c] - this.splat0[i * 4 + c]) * localW
      }
      const disturbed = smoothstep(5, 120, Math.abs(this.positions[i * 3 + 1] - this.baseY[i] - this.skirt[i]))
      // Fresh edifice material is already rock, not vegetation stretched over
      // a growing cone. Leave untouched forested slopes at their natural cover.
      const freshRock = rift ? clearing : Math.max(formationRockCover(p, this.positions[i * 3 + 1] - this.baseY[i] - this.skirt[i],
        distance, this.rockBoundary[i], this.rockRefuge[i]),
        clearing)
      const removedVegetation = sArr[i * 4 + 3] * freshRock
      sArr[i * 4] += removedVegetation
      sArr[i * 4 + 3] -= removedVegetation
      const existingSnow = this.splat0[i * 4 + 2]
      const settledSnow = this.splat1[i * 4 + 2]
      const snow = existingSnow * (1 - disturbed) + settledSnow * disturbed * settlement
      sArr[i * 4] += sArr[i * 4 + 2] - snow
      sArr[i * 4 + 2] = snow
      eArr[i * 2] = this.extra0[i * 2] + (this.extra1[i * 2] - this.extra0[i * 2]) * localW
      eArr[i * 2 + 1] = this.extra0[i * 2 + 1] + (this.extra1[i * 2 + 1] - this.extra0[i * 2 + 1]) * localW
      this.forestSurfaceData[i * 4] = this.positions[i * 3 + 1]
      this.forestSurfaceData[i * 4 + 1] = this.lavaRock[i] ? 0 : sArr[i * 4 + 3]
      this.forestSurfaceData[i * 4 + 2] = this.lavaRock[i] ? 0 : sArr[i * 4 + 2]
    }
  }

  private uploadForestHeights() {
    // Three's DataTexture update ranges are SINGLE-ROW component ranges, not
    // rectangular spans. A multi-row range becomes an oversized width in
    // texSubImage2D and is rejected, leaving lava/trees on stale heights.
    // Use row ranges for small edits; one full upload avoids hundreds of GL
    // calls for the broad changing edifice. Pending cover refreshes stay full.
    if (!this.forestFullUpload && this.edifice.length) {
      const first = Math.floor(this.edifice[0] / SEGMENTS)
      const last = Math.floor(this.edifice[this.edifice.length - 1] / SEGMENTS)
      if (last - first < 8) {
        for (let row = first; row <= last; row++)
          this.forestSurfaceTexture.addUpdateRange(row * SEGMENTS * 4, SEGMENTS * 4)
      } else {
        this.forestSurfaceTexture.clearUpdateRanges()
        this.forestFullUpload = true
      }
    } else {
      this.forestSurfaceTexture.clearUpdateRanges()
      this.forestFullUpload = true
    }
    this.forestSurfaceTexture.needsUpdate = true
  }

  resetSnow() {
    this.snowProgress = 0
    this.lastSnowWrite = 0
  }

  settleSnow(dt: number) {
    if (this.progress < 1 || this.lastSnowWrite >= 1) return
    this.snowProgress = clamp(this.snowProgress + dt / 3, 0, 1)
    if (this.snowProgress - this.lastSnowWrite >= 0.04 || this.snowProgress >= 1) {
      this.writeSplat(1, 1)
      if (this.splatCursor < 0) this.lastSnowWrite = this.splatSnow
    }
  }

  private progTarget = 0
  private progSlicing = false
  private progCursor = 0
  private normalRow = 1
  private lastForestProgress=-1

  /** The seamount has concentric, contiguous rings and no deposit grid.
   * Resolve the Hermite interval once per frame, not once per vertex. The
   * surface texture, mesh and CPU samples then all advance on the same tick. */
  private updateSeamount(p:number) {
    const keys=this.formKeys,frames=this.frames
    let k=0
    while(k<keys.length-2 && p>keys[k+1]) k++
    const a=frames[k],b=frames[k+1],prev=frames[k-1]??a,next=frames[k+2]??b
    const interval=keys[k+1]-keys[k],t=(p-keys[k])/interval
    const left=k ? 1/(keys[k]-keys[k-1]) : 0
    const right=k+2<keys.length ? 1/(keys[k+2]-keys[k+1]) : 0
    const pos=this.positions,base=this.baseY,data=this.forestSurfaceData
    const end=this.edifice.length
    for(let i=0;i<end;i++){
      const slope=(b[i]-a[i])/interval
      const before=left ? (a[i]-prev[i])*left : slope
      const after=right ? (next[i]-b[i])*right : slope
      const h=base[i]+monotoneHermite(a[i],b[i],before,after,interval,t)
      pos[i*3+1]=data[i*4]=h
    }
    const position=this.geometry.attributes.position as THREE.BufferAttribute
    position.addUpdateRange(0,end*3)
    position.needsUpdate=true
    const vent=this.ventHeights!
    const heights=vent.image.data as Float32Array
    for(let i=0;i<heights.length;i++) heights[i]=pos[i*3+1]
    vent.needsUpdate=true
    if(Math.abs(p-this.lastForestProgress)>.002 || p>=1){
      this.uploadForestHeights()
      this.lastForestProgress=p
    }
    if(Math.abs(p-this.splatW)>.1 || p>=1) this.writeSplat(p,1)

    this.refreshNormals(end, p>=1)
  }

  private refreshNormals(end:number, finish:boolean) {
    const pos=this.positions
    // Refresh a band of lighting normals each tick. Central differences on
    // the radial grid avoid rebuilding every face out to the horizon.
    const normal=this.geometry.attributes.normal as THREE.BufferAttribute
    const n=normal.array, stride=SEGMENTS*3
    const last=Math.min(RINGS-1,Math.ceil(end/SEGMENTS))
    const from=finish || this.normalRow>last ? 1 : this.normalRow
    const to=finish ? last+1 : Math.min(last+1,from+20)
    for(let ring=from;ring<to;ring++){
      const start=ring*stride
      for(let i=start;i<start+stride;i+=3){
        const l=i===start ? i+stride-3 : i-3
        const r=i===start+stride-3 ? start : i+3
        const ax=pos[r]-pos[l],ay=pos[r+1]-pos[l+1],az=pos[r+2]-pos[l+2]
        const bx=pos[i+stride]-pos[i-stride],by=pos[i+stride+1]-pos[i-stride+1],bz=pos[i+stride+2]-pos[i-stride+2]
        const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx
        const inv=1/Math.sqrt(x*x+y*y+z*z)
        n[i]=x*inv;n[i+1]=y*inv;n[i+2]=z*inv
      }
    }
    this.normalRow=to>last ? 1 : to
    normal.addUpdateRange(from*stride,(to-from)*stride)
    normal.needsUpdate=true
  }

  /**
   * Advance the edifice. With sliceBudget > 0 the vertex work is spread across
   * frames by stepProgress() so a single frame never eats the whole rebuild;
   * with 0 it applies immediately (reset paths and tests).
   */
  setProgress(p: number, sliceBudget = 0) {
    if (!this.built) return
    this.progress = p
    if (this.formationClock) this.formationClock.value = clamp(p, 0, 1)
    if(this.env?.id==='columbia')return
    if (sliceBudget > 0) {
      this.progTarget = p
      if (!this.progSlicing) {
        this.progSlicing = true
        this.progCursor = 0
      }
      return
    }
    this.progSlicing = false
    this.applyProgressNow(p)
  }

  /** Consume up to budgetMs of a pending sliced progress job. */
  stepProgress(budgetMs: number) {
    if (!this.progSlicing) return
    if(this.ventHeights && !this.depositGrid && !this.blastDamage){
      this.progSlicing=false
      this.updateSeamount(this.progTarget)
      return
    }
    const deadline = performance.now() + budgetMs
    const list = this.edifice
    const p = this.progTarget
    const pos = this.positions
    // Cooled-flow relief lifts the ground where lava has pooled, settling out as
    // the sequence completes so the finished edifice is exactly the surveyed form.
    const relief = this.depositFade(p)
    let i = this.progCursor
    while (i < list.length) {
      const idx = list[i]
      const d = relief > 0.001 ? this.depositHeight(this.xs[idx], this.zs[idx]) * relief : 0
      pos[idx * 3 + 1] = this.baseY[idx] + this.frameHeight(idx, p) + this.skirt[idx] + this.scarHeight(this.xs[idx], this.zs[idx]) + d
      this.forestSurfaceData[idx * 4] = pos[idx * 3 + 1]
      i++
      if ((i & 1023) === 0 && performance.now() > deadline) break
    }
    this.progCursor = i
    if (i >= list.length) {
      this.progSlicing = false
      this.uploadForestHeights()
      const position=this.geometry.attributes.position as THREE.BufferAttribute
      const end=list[list.length-1]+1
      position.addUpdateRange(0,end*3)
      position.needsUpdate = true
      if (Math.abs(p - this.splatW) > (this.riftSections ? .018 : .1) || p >= 1) this.writeSplat(p, 1)
      if (this.riftSections) {
        // Refined fractures have irregular topology; retain face-weighted normals.
        if (++this.normalTick % 6 === 0 || p >= 1) updateIndexedNormals(this.geometry)
      } else this.refreshNormals(end,p>=1)
      this.walls?.update(p)
    }
  }

  private applyProgressNow(p: number) {
    const pos = this.positions
    const relief = this.depositFade(p)
    for (const i of this.edifice) {
      const d = relief > 0.001 ? this.depositHeight(this.xs[i], this.zs[i]) * relief : 0
      pos[i * 3 + 1] = this.baseY[i] + this.frameHeight(i, p) + this.skirt[i] + this.scarHeight(this.xs[i], this.zs[i]) + d
      this.forestSurfaceData[i * 4] = pos[i * 3 + 1]
    }
    this.uploadForestHeights()
    this.geometry.attributes.position.needsUpdate = true
    if (Math.abs(p - this.splatW) > 0.1 || p >= 1) this.writeSplat(p)
    this.normalTick++
    if (this.normalTick % 6 === 0 || p >= 1 || p===0) updateIndexedNormals(this.geometry)
    this.walls?.update(p)
  }

  /** Deposits relax into the surveyed shape over the last stretch of formation. */
  private depositFade(p: number) {
    return 1 - smoothstep(0.8, 1, p)
  }

  private ensureDeposits() {
    if (this.depositGrid) return
    this.depositHalf = this.type.profile.radius * 2.4
    this.depositN = 160
    this.depositStep = (this.depositHalf * 2) / (this.depositN - 1)
    this.depositGrid = new Float32Array(this.depositN * this.depositN)
  }

  resetDeposits() {
    if(this.env?.id==='columbia'){
      this.regionalDeposit.value=0
      this.riftClock.value=-1
    }
    this.depositGrid = null
    this.lavaRock.fill(0)
    this.lavaFootprint.clear()
    this.clearLavaHeat()
  }

  clearLavaHeat() {
    this.lavaHeatMap.clear()
    this.setLavaHeat(0)
  }

  setLavaHeat(value: number) {
    this.flowHeat = clamp(value, 0, 1.4)
    if (this.uniforms.uLavaHeatStrength) this.uniforms.uLavaHeatStrength.value = this.flowHeat
  }

  meltSnowAlongLava(x: number, z: number, radius: number) {
    if (this.lavaHeatMap.stampDisc(x, z, radius)) this.lavaHeatMap.texture.needsUpdate = true
  }

  snowReserve(x:number,z:number) {
    // Use the surveyed pack, even if a sliced snow-settlement update has
    // not yet reached this ring when the operator starts an eruption.
    return this.splat1[this.surfaceVertexIndex(x,z)*4+2]
  }

  /** Stable vertex identity for exact terrain faces and conforming overlays. */
  surfaceVertexIndex(x: number, z: number) {
    const ring = Math.max(0, Math.min(RINGS, Math.round(terrainRingIndex(Math.hypot(x, z)))))
    const angle = (Math.atan2(z, x) + Math.PI * 2) % (Math.PI * 2)
    const sector = Math.round(angle / (Math.PI * 2) * SEGMENTS) % SEGMENTS
    return ring * SEGMENTS + sector
  }

  /** Lava history survives cooling, geometry settlement and cover refreshes.
   * Cleared only by a field reset/new formation, never by a visual fade. */
  markLavaRockVertices(ids: number[]) {
    if (!ids.length) return
    const mark = (i: number) => {
      this.lavaRock[i] = 1
      this.forestSurfaceData[i * 4 + 1] = 0
      this.forestSurfaceData[i * 4 + 2] = 0
    }
    for (const i of ids) {
      if (i < SEGMENTS) for (let j = 0; j < SEGMENTS; j++) mark(j)
      else mark(i)
    }
    this.forestSurfaceTexture.clearUpdateRanges()
    this.forestFullUpload = true
    this.forestSurfaceTexture.needsUpdate = true
  }

  markLavaRockGeometry(geometry: THREE.BufferGeometry, triangles: number[]) {
    if (!triangles.length) return
    const pos = geometry.getAttribute('position'), coverage = geometry.getAttribute('aCoverage')
    let changed = false
    const idx=geometry.index?.array
    for (const i of triangles) {
      const a=idx?.[i]??i,b=idx?.[i+1]??i+1,c=idx?.[i+2]??i+2
      changed = this.lavaFootprint.stampTriangle(
        pos.getX(a), pos.getZ(a), pos.getX(b), pos.getZ(b), pos.getX(c), pos.getZ(c),
        coverage ? coverage.getX(a) : 1, coverage ? coverage.getX(b) : 1,
        coverage ? coverage.getX(c) : 1) || changed
    }
    if (changed) this.lavaFootprint.texture.needsUpdate = true
  }

  /** Add bounded lava thickness where a cooled stream was emplaced. */
  addDeposit(x: number, z: number, amount: number, radius: number) {
    this.ensureDeposits()
    const g = this.depositGrid!
    const N = this.depositN, step = this.depositStep, half = this.depositHalf
    const cx = (x + half) / step, cz = (z + half) / step
    const rad = Math.max(1, radius / step)
    const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(N - 1, Math.ceil(cx + rad))
    const z0 = Math.max(0, Math.floor(cz - rad)), z1 = Math.min(N - 1, Math.ceil(cz + rad))
    const cap = 70
    for (let jz = z0; jz <= z1; jz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const dx = (ix - cx) / rad, dz = (jz - cz) / rad
        const d2 = dx * dx + dz * dz
        if (d2 > 1) continue
        const idx = jz * N + ix
        g[idx] = Math.min(cap, g[idx] + amount * (1 - d2))
      }
    }
  }

  /** Bilinear deposit height at a world position; 0 before init / outside. */
  depositHeight(x: number, z: number) {
    const g = this.depositGrid
    if (!g) return 0
    const N = this.depositN, step = this.depositStep, half = this.depositHalf
    const fx = (x + half) / step, fz = (z + half) / step
    if (fx < 0 || fz < 0 || fx > N - 1 || fz > N - 1) return 0
    const x0 = Math.min(N - 2, Math.floor(fx)), z0 = Math.min(N - 2, Math.floor(fz))
    const tx = fx - x0, tz = fz - z0
    const a = g[z0 * N + x0], b = g[z0 * N + x0 + 1]
    const c = g[(z0 + 1) * N + x0], d = g[(z0 + 1) * N + x0 + 1]
    return a * (1 - tx) * (1 - tz) + b * tx * (1 - tz) + c * (1 - tx) * tz + d * tx * tz
  }

  /** Recompute surface cover when the operator moves the snow line. */
  updateSurface(params: Params) {
    if (!this.built) return
    this.params = params
    if (this.uniforms.uSnowLine) this.uniforms.uSnowLine.value = params.snowLine
    const progress = this.progress
    this.applyProgress(0)
    this.shelter.set(this.shelter0)
    this.bakeSplat(0, this.splat0, this.extra0)
    this.applyProgress(1)
    this.shelter.set(this.shelter1)
    this.bakeSplat(1, this.splat1, this.extra1)
    this.setProgress(progress)
    this.writeSplat(progress)
  }

  /** A simplified, persistent summit and flank scar from a lateral blast. */
  private scarHeight(x: number, z: number, damage = this.blastDamage) {
    if (!damage) return 0
    if (this.type.id === 'caldera') return -calderaFloorDepth(this.type.profile.crater,this.type.profile.height,x,z,damage)
    if (this.type.id === 'strato') {
      return -(this.ventCut?.depth(x, z) ?? 0) * clamp(damage / 0.20, 0, 1)
    }
    const r = this.type.profile.radius
    const crater = Math.exp(-(x * x / (r * r * 0.075) + z * z / (r * r * 0.075)))
    const flank = Math.exp(-((x - r * 0.23) ** 2 / (r * r * 0.14) + z * z / (r * r * 0.055)))
    return -this.type.profile.height * damage * (crater * 0.15 + flank * 0.35)
  }

  get blastDamageValue() { return this.blastDamage }
  /** Increments on every rebuild; lets cached precomputations detect staleness. */
  get revision() { return this.revisionCount }
  get excavationRadius() {
    if (this.type.id === 'caldera') {
      return this.type.profile.crater*1.9
    }
    return this.type.id === 'strato'
      ? this.ventCut?.extent ?? this.type.profile.crater * 2.2
      : this.type.profile.radius * 0.6
  }

  removedDepth(x: number, z: number, targetDamage: number) {
    return Math.max(0, this.scarHeight(x, z) - this.scarHeight(x, z, targetDamage))
  }

  setBlastDamage(amount: number, invalidateGrid = true) {
    if (!amount && !this.blastDamage && !this.gridDamage) return
    this.blastDamage = clamp(amount, 0, 1)
    if (this.uniforms.uMouthCleared) this.uniforms.uMouthCleared.value = this.blastDamage
    const field = this.blastField
    if (field && field.revision === this.revisionCount &&
      this.blastDamage >= field.base - 1e-9 && this.blastDamage <= field.target + 1e-9) {
      this.applyBlastField(field, invalidateGrid)
      return
    }
    if (invalidateGrid && this.grid) {
      // The base survey has not changed: update only the scar contribution
      // instead of lazily rebaking 65,536 expensive analytic heights in FX.
      const step = GRID_EXTENT * 2 / (GRID_N - 1)
      const extent = this.type.id === 'strato' || this.type.id === 'caldera' ? this.excavationRadius : GRID_EXTENT
      const first = clamp(Math.floor((GRID_EXTENT - extent) / step), 0, GRID_N - 1)
      const last = clamp(Math.ceil((GRID_EXTENT + extent) / step), 0, GRID_N - 1)
      for (let j = first; j <= last; j++) {
        const z = -GRID_EXTENT + j * step
        for (let i = first; i <= last; i++) {
          const x = -GRID_EXTENT + i * step
          this.grid[j * GRID_N + i] += this.scarHeight(x, z) - this.scarHeight(x, z, this.gridDamage)
        }
      }
      this.gridDamage = this.blastDamage
    }
    if (!this.built) return
    for (const i of this.edifice) {
      this.positions[i * 3 + 1] = this.baseY[i] + this.frameHeight(i, this.progress) +
        this.skirt[i] + this.scarHeight(this.xs[i], this.zs[i])
      this.forestSurfaceData[i * 4] = this.positions[i * 3 + 1]
    }
    this.uploadForestHeights()
    this.geometry.attributes.position.needsUpdate = true
    this.normalTick++
    if (this.normalTick % 2 === 0 || invalidateGrid) updateIndexedNormals(this.geometry)
  }

  /**
   * Damage response ramp of scarHeight: every type factors the scar as
   * spatial(x, z) * g(damage) with g linear up to a saturation knee
   * (strato 0.20, caldera 0.40, everything else unbounded within 0..1).
   */
  private blastResponseG(d: number) {
    if (this.type.id === 'strato') return clamp(d / 0.2, 0, 1)
    if (this.type.id === 'caldera') return clamp(d / 0.4, 0, 1)
    return d
  }

  /**
   * Bake the blast-scar delta field for an upcoming eruption while the scene
   * idles. Because scarHeight factors as spatial(x, z) * g(damage), every
   * intermediate deformation of the opening salvo is the same fixed field
   * scaled by one scalar; the explosion frames then only do multiply-adds
   * instead of re-evaluating the scar analytic across the survey grid and
   * the whole edifice. Idempotent per (revision, base, target).
   */
  prepareBlastField(target: number) {
    if (!this.built || target <= this.blastDamage + 1e-6) {
      this.blastField = null
      return
    }
    if (this.blastField && this.blastField.revision === this.revisionCount &&
      this.blastField.target === target && this.blastField.base === this.blastDamage) return
    const step = GRID_EXTENT * 2 / (GRID_N - 1)
    const extent = this.type.id === 'strato' || this.type.id === 'caldera' ? this.excavationRadius : GRID_EXTENT
    const first = clamp(Math.floor((GRID_EXTENT - extent) / step), 0, GRID_N - 1)
    const last = clamp(Math.ceil((GRID_EXTENT + extent) / step), 0, GRID_N - 1)
    const gridDelta = new Float32Array(GRID_N * GRID_N)
    for (let j = first; j <= last; j++) {
      const z = -GRID_EXTENT + j * step
      const row = j * GRID_N
      for (let i = first; i <= last; i++) {
        const x = -GRID_EXTENT + i * step
        gridDelta[row + i] = this.scarHeight(x, z, target) - this.scarHeight(x, z, this.blastDamage)
      }
    }
    const edificeDelta = new Float32Array(this.edifice.length)
    const edificeY0 = new Float32Array(this.edifice.length)
    for (let k = 0; k < this.edifice.length; k++) {
      const i = this.edifice[k]
      edificeY0[k] = this.positions[i * 3 + 1]
      edificeDelta[k] = this.scarHeight(this.xs[i], this.zs[i], target) -
        this.scarHeight(this.xs[i], this.zs[i], this.blastDamage)
    }
    this.blastField = {
      revision: this.revisionCount, base: this.blastDamage, target,
      gridDelta, edificeDelta, edificeY0, gridC: 0,
    }
  }

  /** Scale the precomputed scar field to the current blast damage. Produces
   * exactly the same survey grid, edifice heights and normals as driving
   * setBlastDamage's general path frame by frame. */
  private applyBlastField(field: BlastField, invalidateGrid: boolean) {
    const gb = this.blastResponseG(field.base)
    const gt = this.blastResponseG(field.target)
    const c = gt > gb ? (this.blastResponseG(this.blastDamage) - gb) / (gt - gb) : 0
    if (invalidateGrid && this.grid) {
      const dc = c - field.gridC
      field.gridC = c
      if (dc !== 0) {
        const step = GRID_EXTENT * 2 / (GRID_N - 1)
        const extent = this.type.id === 'strato' || this.type.id === 'caldera' ? this.excavationRadius : GRID_EXTENT
        const first = clamp(Math.floor((GRID_EXTENT - extent) / step), 0, GRID_N - 1)
        const last = clamp(Math.ceil((GRID_EXTENT + extent) / step), 0, GRID_N - 1)
        const g = this.grid
        for (let j = first; j <= last; j++) {
          const row = j * GRID_N
          for (let i = first; i <= last; i++) g[row + i] += field.gridDelta[row + i] * dc
        }
      }
      this.gridDamage = this.blastDamage
    }
    if (!this.built) return
    const pos = this.positions
    for (let k = 0; k < field.edificeY0.length; k++) {
      const idx = this.edifice[k]
      const y = field.edificeY0[k] + field.edificeDelta[k] * c
      pos[idx * 3 + 1] = y
      this.forestSurfaceData[idx * 4] = y
    }
    // The scar animation drives setBlastDamage per frame; a full forest-texture
    // upload plus a normal rebake on each would be pure texture bandwidth for a
    // slow 1.4 s ease. Refresh both on a third of the frames (always on the
    // settling frame) — the deformation is invisible at this rate.
    this.blastFlushTick++
    const flush = invalidateGrid || this.blastFlushTick % 3 === 0
    if (flush) {
      this.uploadForestHeights()
      this.geometry.attributes.position.needsUpdate = true
    }
    this.normalTick++
    if (flush && (this.normalTick % 2 === 0 || invalidateGrid)) updateIndexedNormals(this.geometry)
  }

  analyticProgress(x: number, z: number) {
    return this.analyticBase(x, z) + formationHeight(this.type, this.params, x, z, this.progress, craterRotation(this.env, this.type), undefined, this.env.id) +
      summitGroundCorrection(this.env, this.type, x, z) * smoothstep(0, 0.8, this.progress)
  }

  /**
   * Bake a 0..1 "shelter" value from local terrain curvature. Convex crests
   * and ribs score low (wind scours them), hollows and gully floors score
   * high (snow settles there). Duplicated ring-0 vertices and the outer skirt
   * stay neutral.
   */
  private computeShelter() {
    const pos = this.positions
    const raw = this.shelter
    raw.fill(0.5)
    for (let i = SEGMENTS; i < VERT_COUNT - SEGMENTS * 3; i++) {
      const x = this.xs[i], z = this.zs[i], y = pos[i * 3 + 1]
      // Fixed world-space neighbourhoods work on both the dense cone and
      // distant mountains. A mesh-index Laplacian shrinks with LOD and used
      // to lose almost all ridge discrimination on the surrounding ranges.
      let shelter = 0
      for (const distance of [160, 380]) {
        const mean = (
          this.renderedHeight(x + distance, z) + this.renderedHeight(x - distance, z) +
          this.renderedHeight(x, z + distance) + this.renderedHeight(x, z - distance)
        ) / 4
        shelter += clamp(0.5 + (mean - y) / (distance * 0.20), 0, 1) * 0.5
      }
      raw[i] = shelter
    }
    // One smoothing pass removes the grid-scale noise but keeps the radial
    // gullies and the crater bowl.
    const attr = this.geometry.getAttribute('aShelter') as THREE.BufferAttribute
    const arr = attr.array as Float32Array
    for (let ring = 1; ring < RINGS; ring++) {
      for (let j = 0; j < SEGMENTS; j++) {
        const i = ring * SEGMENTS + j
        const inRing = ring > 1 ? ring - 1 : ring
        const outRing = ring < RINGS ? ring + 1 : ring
        const iIn = inRing * SEGMENTS + j
        const iOut = outRing * SEGMENTS + j
        const iL = ring * SEGMENTS + (j + SEGMENTS - 1) % SEGMENTS
        const iR = ring * SEGMENTS + (j + 1) % SEGMENTS
        arr[i] = (raw[i] * 2 + raw[iIn] + raw[iOut] + raw[iL] + raw[iR]) / 6
      }
    }
    for (let j = 0; j < SEGMENTS; j++) {
      arr[j] = 0.5
      arr[RINGS * SEGMENTS + j] = 0.5
    }
    for (let i = 0; i < VERT_COUNT; i++) raw[i] = arr[i]
    attr.needsUpdate = true
  }

  private bakeSplat(p: number, sArr: Float32Array, eArr: Float32Array) {
    const env = this.env
    const normals = this.geometry.attributes.normal as THREE.BufferAttribute
    const sea = env.seaLevel
    const snowLine = effectiveSnowLine(env, this.params)
    // Fresh scoria keeps its dark colour; the profile's ash figure is tuned
    // for the hazard model, not for how much tephra has settled on the cone.
    const ashBase = this.type.profile.ash * (this.type.id === 'cinder' ? 0.55 : 1)

    for (let i = 0; i < VERT_COUNT; i++) {
      const x = this.xs[i]
      const z = this.zs[i]
      const y = this.baseY[i] + this.frameHeight(i, p)
      // Classify cover using a neighbourhood normal, not each individual
      // triangle's ridge spike. Keep the render normal for lighting.
      const ring = Math.floor(i / SEGMENTS)
      const segment = i % SEGMENTS
      const left = ring * SEGMENTS + (segment + SEGMENTS - 1) % SEGMENTS
      const right = ring * SEGMENTS + (segment + 1) % SEGMENTS
      const inner = Math.max(0, ring - 1) * SEGMENTS + segment
      const outer = Math.min(RINGS, ring + 1) * SEGMENTS + segment
      const ny = (normals.getY(i) * 4 + normals.getY(left) + normals.getY(right) +
        normals.getY(inner) + normals.getY(outer)) / 8
      const n = fbm2(x * 0.0016, z * 0.0016, 3, 2.03, 0.5, 5)
      const n2 = fbm2(x * 0.0065, z * 0.0065, 2, 2.05, 0.5, 71)
      const r = Math.hypot(x, z)
      if (p === 1) {
        // Connected gentle concavities can retain forest below the rock ribs.
        // Noise only breaks up the edge; slope, shelter and deposition decide
        // whether a valley is actually suitable for surviving vegetation.
        this.rockRefuge[i] = .9 * smoothstep(.72, .94, ny) *
          smoothstep(.4, .78, this.shelter[i]) *
          smoothstep(.08, .28, r / this.type.profile.radius) *
          (1 - smoothstep(220, 850, Math.abs(this.frameHeight(i, 1))))
        this.rockBoundary[i] = clamp(.9 + (n - .5) * .65 + (n2 - .5) * .22 +
          (1 - ny) * .25 - this.rockRefuge[i] * .18, .62, 1.2)
      }
      const cover = landCoverAt(env.id, x, z)
      if (p === 0) {
        const ice = this.geometry.getAttribute('aIce') as THREE.BufferAttribute
        ice.setXY(i, mappedIceWeight(env.id, cover, ny), this.baseY[i])
      }

      const slope = smoothstep(0.34, 0.78, ny)
      let snow = 0
      let veg = 0
      let sand = 0

      if (env.snow > 0.01) {
        // Ragged, tongue-hugging snow line. The altitude ramp is deliberately
        // broad so coverage grades in over a whole flank instead of drawing a
        // white ring at one elevation. In sheltered gullies the line sits
        // lower, so tongues follow the terrain rather than floating on it.
        const accumulation = smoothstep(0.12, 0.88, this.shelter[i])
        const line =
          snowLine + (n - 0.5) * 220 + (n2 - 0.5) * 160 - 120 * accumulation
        const altitude = smoothstep(line - 480, line + 260, y)
        // Above ~45 degrees the pack sheds; gentler benches and the summit
        // plateau hold it. This is what leaves rock ribs in the steep faces.
        const slopeHold = smoothstep(0.38, 0.92, ny)
        snow = env.snow * altitude * (0.10 + 0.82 * slopeHold) * (0.78 + 0.22 * n)
        // Deep pack belongs in concavities. Convex wind-scoured ridges only
        // retain a dusting, even when they are above the regional snow line.
        snow *= 0.26 + 0.84 * accumulation
        const summitPack = smoothstep(snowLine + 120, snowLine + 1200, y)
        snow += (1 - snow) * summitPack * 0.045 * (0.2 + 0.8 * accumulation)
        if (p === 0 && cover === 70 && y > snowLine - 380)
          snow = Math.max(snow, 0.82 * accumulation * smoothstep(0.32, 0.78, ny))
      }

      if (y > sea + 30) {
        const treeline = snowLine - 700
        veg =
          env.veg *
          smoothstep(treeline + 200, treeline - 950, y) *
          slope *
          (0.60 + 0.40 * n)
        // Vegetation yields to snow locally, not to the environment-wide
        // snow scalar: an alpine valley floor is green even when the peaks
        // above it are white.
        veg *= 1 - smoothstep(0.05, 0.92, snow)
        if (cover !== null) {
          const observed = vegetationWeightAt(env.id, x, z) ?? 0
          const newEdifice = smoothstep(
            10 + (n - 0.5) * 35,
            650 + (n2 - 0.5) * 250,
            Math.abs(this.frameHeight(i, p)),
          )
          veg = observed * (1 - newEdifice) * slope * (1 - smoothstep(0.05, 0.92, snow))
        }
      }

      if (env.sand > 0.01 && y > sea - 4) {
        sand =
          env.sand *
          smoothstep(sea + 12 + (n - .5) * 6, sea + 1, y) *
          smoothstep(0.78, 0.98, ny) *
          (0.55 + 0.45 * n)
      }

      const dv = r / this.type.profile.radius
      let ash = 0
      if (ashBase > 0.02) {
        ash =
          ashBase * p *
          // Ash falls out over a few edifice radii, not across the whole
          // basin: a uniform blanket turns the plain into grey felt.
          smoothstep(2.5, 0.3, dv + (n - 0.5) * 0.9 + (n2 - 0.5) * 0.35) *
          (0.45 + 0.55 * n) *
          (0.6 + 0.4 * smoothstep(0.4, 0.85, ny))
      }

      // Snow blankets any ash that fell earlier: keep the two from fighting.
      ash *= 1 - snow * 0.85

      let total = snow + veg + sand + ash
      if (total > 0.92) {
        const s = 0.92 / total
        snow *= s
        veg *= s
        sand *= s
        ash *= s
        total = 0.92
      }
      const rock = Math.max(0, 1 - total)

      sArr[i * 4] = rock
      sArr[i * 4 + 1] = ash
      sArr[i * 4 + 2] = snow
      sArr[i * 4 + 3] = veg
      eArr[i * 2] = sand
      eArr[i * 2 + 1] = clamp(r / 1000, 0, 40)
    }
    if (p === 0) this.geometry.getAttribute('aIce').needsUpdate = true
  }

  setAsh(v: number) {
    if (this.uniforms.uAsh) this.uniforms.uAsh.value = v
  }


  setHeat(v: number) {
    if (this.uniforms.uHeat) this.uniforms.uHeat.value = v
  }

  setRiftTime(p:number) {
    this.riftClock.value=p
    if(this.env?.id==='columbia' && p>=1)this.regionalDeposit.value=1
  }

  get progressValue() {
    return this.progress
  }

  /** Bilinear ground elevation grid used by pyroclastic particles. */
  ensureGrid(rows = GRID_N) {
    if (this.gridRow === GRID_N) return
    const g = this.grid ??= new Float32Array(GRID_N * GRID_N)
    const step = (GRID_EXTENT * 2) / (GRID_N - 1)
    const end=Math.min(GRID_N,this.gridRow+rows)
    for (let y = this.gridRow; y < end; y++) {
      const wz = -GRID_EXTENT + y * step
      for (let x = 0; x < GRID_N; x++) {
        const wx = -GRID_EXTENT + x * step
        g[y * GRID_N + x] = this.analytic(wx, wz)
      }
    }
    this.gridRow = end
    this.gridDamage = this.blastDamage
  }

  sampleGround(x: number, z: number) {
    if (!this.grid || this.gridRow < GRID_N) this.ensureGrid()
    const g = this.grid!
    const step = (GRID_EXTENT * 2) / (GRID_N - 1)
    const fx = (x + GRID_EXTENT) / step
    const fy = (z + GRID_EXTENT) / step
    const x0 = clamp(Math.floor(fx), 0, GRID_N - 2)
    const y0 = clamp(Math.floor(fy), 0, GRID_N - 2)
    const tx = clamp(fx - x0, 0, 1)
    const ty = clamp(fy - y0, 0, 1)
    const a = g[y0 * GRID_N + x0]
    const b = g[y0 * GRID_N + x0 + 1]
    const c = g[(y0 + 1) * GRID_N + x0]
    const d = g[(y0 + 1) * GRID_N + x0 + 1]
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty
  }

  /** Exact analytic height, used for routing lava. */
  analytic(x: number, z: number) {
    return terrainHeight(this.env, this.type, this.params, x, z) + this.scarHeight(x, z)
  }

  /** Site ground before the edifice, used for camera framing. */
  analyticBase(x: number, z: number) {
    return baseHeight(this.env, x, z, this.type.profile.radius)
  }

  /**
   * Intersect the radial mesh in plan view. Unlike the analytic height field,
   * this returns the actual triangulated surface displayed by WebGL, allowing
   * flows to hug coarse terrain without floating above it or disappearing.
   */
  renderedHeight(x: number, z: number) {
    const coarse = this.renderedSample(x, z)
    const ground=this.lakeGrade ? this.lakeGrade(x,z,coarse) : coarse
    return this.coastReady ? this.coastHeight(x, z, ground) : ground
  }

  setCoastReady(ready: boolean) {
    this.coastReady = ready
    this.coastReadyUniform.value = ready ? 1 : 0
    if (this.uniforms.uCoastReady) this.uniforms.uCoastReady.value = ready ? 1 : 0
  }

  /** Reconcile low banks and DEM noise with the observed lake footprint.
   * Include the corners of coarse cells crossing the waterline, but keep
   * high ground (cliffs, volcanic islands) and later deformation intact. */
  fitLakeBeds(side:number,step:number,levels:Float32Array,mask:Float32Array) {
    if (this.progress>0 || this.lakeCover) return
    const extended=extendLakeLevels(side,levels)
    // The static detail must never cover a growing volcano. Within its
    // footprint grade the original vertices so deformation stays additive.
    const moving=new Uint8Array(VERT_COUNT)
    for (const i of this.edifice) moving[i]=1
    const grade=(x:number,z:number,y:number,coast?:THREE.BufferAttribute|THREE.InterleavedBufferAttribute,index?:number)=>
      lakeGround(x,z,y,side,step,mask,extended,coast,index)
    const nearby=new Uint8Array(VERT_COUNT)
    let changed=false
    for (let i=0;i<VERT_COUNT;i++) {
      const x=this.xs[i],z=this.zs[i]
      const col=Math.round(x/step+(side-1)/2),row=Math.round(z/step+(side-1)/2)
      if (col<0 || row<0 || col>=side || row>=side) continue
      const ring=Math.floor(i/SEGMENTS)
      const reach=Math.ceil(Math.max(terrainRingRadius(ring)*Math.PI*2/SEGMENTS,
        terrainRingRadius(ring+1)-terrainRingRadius(ring))/step)
      // Only the transition needs tessellation. Include a guard row so
      // the outer edges retain their original positions and normals.
      const radius=reach+1
      for (let r=Math.max(0,row-radius);r<=Math.min(side-1,row+radius) && !nearby[i];r++) {
        for (let c=Math.max(0,col-radius);c<=Math.min(side-1,col+radius);c++) {
          const k=r*side+c
          if (Number.isFinite(extended[k]) && mask[k]>0 && mask[k]<1) {
            nearby[i]=1
            break
          }
        }
      }
      const level=levels[row*side+col]
      const bed=moving[i] ? grade(x,z,this.baseY[i]) :
        Number.isFinite(level) && mask[row*side+col]>=1 ? level-3 : this.baseY[i]
      if (bed===this.baseY[i]) continue
      this.positions[i*3+1]+=bed-this.baseY[i]
      this.baseY[i]=bed
      this.forestSurfaceData[i*4]=this.positions[i*3+1]
      changed=true
    }
    this.lakeDetail=refineLakeShore(this.mesh,nearby,moving,grade)
    this.bindLake({side,step,mask,extended})
    if (!changed) return
    this.geometry.attributes.position.needsUpdate=true
    this.geometry.attributes.aBaseHeight.needsUpdate=true
    this.geometry.computeVertexNormals()
    this.uploadForestHeights()
    this.walls?.update(0)
  }

  private bindLake(field: NonNullable<Terrain['lakeField']>) {
    this.lakeField=field
    const {side,step,mask,extended}=field
    this.lakeCover=(x,z)=>lakeCoverage(x,z,side,step,mask,extended)
    if (this.lakeDetail) this.lakeGrade=(x,z,y)=>{
      const active=this.type.id==='fissure' ? Math.abs(z)<3900 && Math.abs(x)<(this.env.id==='fault' ? 3800 : 2100) :
        x*x+z*z<(this.type.profile.radius*1.5)**2
      return active ? y : lakeGround(x,z,y,side,step,mask,extended)
    }
  }

  private clearLakeDetail() {
    this.lakeField=undefined
    this.lakeGrade=undefined
    this.lakeCover=undefined
    if (!this.lakeDetail) return
    this.lakeDetail.removeFromParent()
    this.lakeDetail.geometry.dispose()
    this.lakeDetail=undefined
    this.geometry.setDrawRange(0,Infinity)
  }

  linkShore(uniforms: Record<string, THREE.IUniform>) {
    this.shoreUniforms = { ...uniforms, uHasShore: { value: 1 } }
    Object.assign(this.uniforms, this.shoreUniforms)
  }

  coastHeight(x: number, z: number, coarse: number) {
    if (!this.env?.water || Math.abs(coarse - this.env.seaLevel) >= COAST_BAND || Math.hypot(x, z) >= COAST_RADIUS) return coarse
    const detailed = this.analyticProgress(x, z) + this.scarHeight(x, z) +
      (this.depositFade(this.progress) > .001 ? this.depositHeight(x, z) * this.depositFade(this.progress) : 0)
    return coastalSurfaceHeight(coarse, detailed, this.env.seaLevel, Math.hypot(x, z))
  }

  /** Same triangle interpolation as the visible material, for detailed trees. */
  forestSurfaceAt(x: number, z: number) {
    // The survey's dry pixel can extend over the smoothed waterline.
    if (this.lakeCover && this.lakeCover(x,z)>.12) return {vegetation:0,snow:0}
    return { vegetation: this.renderedSample(x, z, 3), snow: this.renderedSample(x, z, 2) }
  }

  private renderedSample(x: number, z: number, component = -1) {
    const radius = Math.hypot(x, z)
    if (radius >= WORLD_RADIUS) return component < 0 ? this.analytic(x, z) : 0
    const values = component < 0 ? this.positions : this.geometry.getAttribute('aSplat').array
    const stride = component < 0 ? 3 : 4
    const channel = component < 0 ? 1 : component
    const regional=component<0 && this.progress>0 && this.env?.id==='columbia' &&
      this.floodMap?.userData.pixels && this.geography?.userData.pixels
    const value = (i: number) => regional
      ? regionalHeight(this.xs[i],this.positions[i*3+1],this.zs[i],this.progress,this.floodMap!,this.geography!,
          this.fractures,this.riftClock.value,this.regionalDeposit.value>0,this.iceHistory,this.missoula)
      : component === 3 && this.lavaRock?.[i] ? 0 : values[i * stride + channel]
    if (radius < 0.001) return value(0)
    const ring = Math.max(1, Math.min(RINGS, Math.ceil(terrainRingIndex(radius))))
    const angle = (Math.atan2(z, x) + Math.PI * 2) % (Math.PI * 2)
    const sector = Math.floor(angle / (Math.PI * 2) * SEGMENTS)
    const heightInTriangle = (a: number, b: number, c: number): number | null => {
      const ax = this.xs[a], az = this.zs[a]
      const bx = this.xs[b], bz = this.zs[b]
      const cx = this.xs[c], cz = this.zs[c]
      const denom = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
      if (Math.abs(denom) < 1e-8) return null
      const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denom
      const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denom
      const wc = 1 - wa - wb
      if (wa < -1e-5 || wb < -1e-5 || wc < -1e-5) return null
      if (component<0 && this.walls) {
        const refined=this.walls.height(a,c,wa,wb,wc)
        if (refined!==undefined) return refined
      }
      return wa * value(a) + wb * value(b) + wc * value(c)
    }
    // A polygonal ring lies just inside its circular radius; checking the
    // neighbouring band handles points close to a ring boundary.
    for (let i = Math.max(1, ring - 1); i <= Math.min(RINGS, ring + 1); i++) {
      const j = sector % SEGMENTS
      const jn = (j + 1) % SEGMENTS
      const a = (i - 1) * SEGMENTS + j
      const b = (i - 1) * SEGMENTS + jn
      const c = i * SEGMENTS + j
      const d = i * SEGMENTS + jn
      const y = heightInTriangle(a, d, c) ?? heightInTriangle(a, b, d)
      if (y !== null) return y
    }
    return component < 0 ? this.analytic(x, z) : 0
  }

  /** Actual surface faces overlapping a plan-view box, for conforming flow meshes. */
  surfaceTriangles(minX: number, minZ: number, maxX: number, maxZ: number): GroundTriangle[] {
    return [...this.iterateSurfaceTriangles(minX, minZ, maxX, maxZ)]
  }

  /** Lazy equivalent for frame-budgeted excavation preparation. */
  *iterateSurfaceTriangles(minX: number, minZ: number, maxX: number, maxZ: number): Generator<GroundTriangle> {
    const nearX = clamp(0, minX, maxX), nearZ = clamp(0, minZ, maxZ)
    const minR = Math.hypot(nearX, nearZ)
    const maxR = Math.max(...[minX, maxX].flatMap(x => [minZ, maxZ].map(z => Math.hypot(x, z))))
    const first = Math.max(1, Math.floor(terrainRingIndex(minR)))
    const last = Math.min(RINGS, Math.ceil(terrainRingIndex(maxR)) + 1)
    const centre = Math.atan2((minZ + maxZ) / 2, (minX + maxX) / 2)
    const angleStep = Math.PI * 2 / SEGMENTS
    const angles = [minX, maxX].flatMap(x => [minZ, maxZ].map(z =>
      Math.atan2(Math.sin(Math.atan2(z, x) - centre), Math.cos(Math.atan2(z, x) - centre))))
    const all = minX <= 0 && maxX >= 0 && minZ <= 0 && maxZ >= 0
    const j0 = all ? 0 : Math.floor((centre + Math.min(...angles)) / angleStep) - 1
    const j1 = all ? SEGMENTS - 1 : Math.ceil((centre + Math.max(...angles)) / angleStep) + 1
    const point = (id: number) => new THREE.Vector3(this.positions[id * 3], this.positions[id * 3 + 1], this.positions[id * 3 + 2])
    for (let ring = first; ring <= last; ring++) {
      for (let sector = j0; sector <= j1; sector++) {
        const j = (sector % SEGMENTS + SEGMENTS) % SEGMENTS, next = (j + 1) % SEGMENTS
        const a = (ring - 1) * SEGMENTS + j, b = (ring - 1) * SEGMENTS + next
        const c = ring * SEGMENTS + j, d = ring * SEGMENTS + next
        if (!this.walls || !(yield* this.walls.triangles(a,c,minX,minZ,maxX,maxZ))) yield [point(a), point(d), point(c)]
        if (!this.walls || !(yield* this.walls.triangles(a,d,minX,minZ,maxX,maxZ))) yield [point(a), point(b), point(d)]
      }
    }
  }

  terrainEnv() {
    return this.env
  }

  dispose() {
    this.light.dispose()
    this.walls?.dispose()
    this.clearLakeDetail()
    this.lavaFootprint.dispose()
    this.lavaHeatMap.dispose()
    this.forestSurfaceTexture.dispose()
    this.ventHeights?.dispose()
    this.coverMask.dispose()
    this.geometry.dispose()
    this.material.dispose()
    this.coastDepth?.dispose()
  }
}
