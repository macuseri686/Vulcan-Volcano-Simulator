import * as THREE from 'three'
import type { EnvironmentDef, VolcanoType } from '../sim/data'
import { FORMATION_EVENTS, eventProgress, type FormationEvent, type FormationProcess } from '../sim/formation'
import { fissureTrace } from '../sim/terrainMath'
import { displayedFlowLifecycle, formationLayerOrder, spillRoute, lavaEpisodes, poolFootprint, poolSurfaceState, poolFeeder, formationSheetSize, sheetFootprint, sampleFootprint, lavaFumeRate, type LavaEpisode, type LayerClock } from './formationFlow'
import { drapeGeometrySteps } from './drape'
import { clamp, mulberry32, smoothstep, GLSL_NOISE } from '../lib/noise'
import { FOREST_GROUND_GLSL } from './forestGround'
import { lavaVertex, lavaFragment } from './lavaSurface'
import type { Terrain } from './terrain'
import { lavaRadiance } from '../sim/lighting'
import { linkDaylight } from './daylight'
import { rockGeometry } from './rockGeometry'
import { formationJetShape, formationClastRate, formationClastHeat } from './formationJet'

type Flow = { mesh: THREE.Mesh; event: FormationEvent; u: Record<string, THREE.IUniform>; frozen: boolean; center: { x: number; z: number }[]; preparation?: Generator<void, THREE.BufferGeometry>; poolDepth?: number; poolOutlet?: { x: number; z: number }[]; deposited?: number; poolOrigin?: { x: number; z: number }; feeder?: Flow; feedOnly?: boolean; clock?: LayerClock; rockSamples?: { id: number; arrival: number }[]; rockCursor?: number; rockTriangles?: { index: number; arrival: number }[]; triangleCursor?: number; fumeBudget?: number }
type Clast = {
  kind: FormationProcess; x0: number; z0: number; y0: number; x1: number; z1: number
  age: number; flight: number; peak: number; size: number; spin: number
}
type Puff = { x: number; z: number; y: number; vx: number; vz: number; age: number; life: number; size: number; bubble: boolean; fume?: boolean }
type Roof = { mesh: THREE.Mesh; x: number; z: number; height: number; angle: number }
type Extrusion = { mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>; event: FormationEvent; x: number; z: number; size: number }

/** Visible transport and emplacement during a compressed geological history.
 * Fixed pools + ground-texture draping keep formation off the mesh-build path.
 * Clasts represent parcels of deposits, not a literal particle-per-tonne model. */
export class FormationSystem {
  readonly group = new THREE.Group()
  private type!: VolcanoType
  private env!: EnvironmentDef
  private flows: Flow[] = []
  private roof: Roof[] = []
  private extrusions: Extrusion[] = []
  private groundwater: THREE.Mesh | null = null
  private particles: Clast[] = []
  private puffs: Puff[] = []
  private smokeActivity = 0
  /** Smoothed 0..1 presence of visible smoke/steam/ash puffs. */
  get activity() { return this.smokeActivity }
  private flowDischarge = 0
  private surfaceHeat = 0
  get chamberActivity() {
    return { discharge: this.flowDischarge, heat: Math.max(this.surfaceHeat, clamp(this.clastLightPower, 0, 1)) }
  }
  private budgets: number[] = []
  /** Lava flows are routed and built only when their event first activates, so
   * each stream emplaces on the surface as it was at that moment of growth. */
  private lavaBuilt: boolean[] = []
  private lavaEvents: LavaEpisode[] = []
  private random = mulberry32(4817)
  private readonly dummy = new THREE.Object3D()
  private readonly color = new THREE.Color()
  private readonly capacity = 1400
  private readonly heat = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1)
  private readonly clasts: THREE.InstancedMesh
  private readonly smoke: THREE.Points
  get smokeObject() { return this.smoke }
  private readonly puffPositions = new Float32Array(512 * 3)
  private readonly puffSizes = new Float32Array(512)
  private readonly puffAlphas = new Float32Array(512)
  private readonly lights = Array.from({ length: 3 }, () => new THREE.PointLight(0xff681a, 0, 1600, 2))
  readonly heatSources = Array.from({ length: 3 }, () => ({ position: new THREE.Vector3(), radius: 100, power: 0 }))
  private readonly daylightUniform = { value: 1 }
  private readonly jetDirection = new THREE.Vector3()
  private readonly jetAxis = new THREE.Vector3(0, 1, 0)
  private readonly clastLightPosition = new THREE.Vector3()
  private clastLightPower = 0

  constructor(private terrain: Terrain) {
    this.group.add(...this.lights)
    const geometry = rockGeometry(4817, 2)
    geometry.setAttribute('aHeat', this.heat)
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .88, vertexColors: true })
    material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aHeat;\nvarying float vClastHeat;\nvarying vec3 vClastPosition;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClastHeat=aHeat;\nvClastPosition=position;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vClastHeat;\nvarying vec3 vClastPosition;\n${GLSL_NOISE}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float skin = vfbm(vClastPosition.xy*4.6+vClastPosition.z*2.7);
          float cracks = 1.-smoothstep(.018,.085,abs(skin-.47));
          float hot = smoothstep(.05,.95,vClastHeat);
          vec3 clastRadiance = mix(vec3(2.,.025,.001),vec3(12.,3.8,.6),hot);
          totalEmissiveRadiance += clastRadiance * pow(vClastHeat,2.4) * (.22+cracks*.85+smoothstep(.48,.72,skin)*.5);
          diffuseColor.rgb *= .18+skin*.32;
        `)
    }
    this.clasts = new THREE.InstancedMesh(geometry, material, this.capacity)
    this.clasts.count = 0
    this.clasts.frustumCulled = false
    this.clasts.castShadow = true
    this.clasts.receiveShadow = true
    this.clasts.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.group.add(this.clasts)

    const puffGeometry = new THREE.BufferGeometry()
    puffGeometry.setAttribute('position', new THREE.BufferAttribute(this.puffPositions, 3).setUsage(THREE.DynamicDrawUsage))
    puffGeometry.setAttribute('aSize', new THREE.BufferAttribute(this.puffSizes, 1).setUsage(THREE.DynamicDrawUsage))
    puffGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.puffAlphas, 1).setUsage(THREE.DynamicDrawUsage))
    const puffMaterial = new THREE.ShaderMaterial({
      uniforms: {
        ...THREE.UniformsLib.fog,
        uPointScale: { value: 1200 },
        uColor: { value: new THREE.Color(.54, .52, .49) },
      },
      fog: true,
      vertexShader: `#include <fog_pars_vertex>
        attribute float aSize; attribute float aAlpha; varying float vAlpha; uniform float uPointScale;
        void main(){
          vec4 mvPosition=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*mvPosition;
          #include <fog_vertex>
          gl_PointSize=clamp(aSize*uPointScale/max(1.0,-mvPosition.z),1.0,420.0);vAlpha=aAlpha;}`,
      fragmentShader: `#include <fog_pars_fragment>
        varying float vAlpha; uniform vec3 uColor;
        void main(){float r=length(gl_PointCoord-.5);if(r>.5)discard;
          gl_FragColor=vec4(uColor,vAlpha*(1.0-smoothstep(.05,.5,r)));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false,
    })
    this.smoke = new THREE.Points(puffGeometry, puffMaterial)
    this.smoke.renderOrder = 3
    this.smoke.frustumCulled = false
    this.group.add(this.smoke)
    this.group.visible = false
  }

  start(type: VolcanoType, env: EnvironmentDef) {
    this.clear()
    this.type = type
    this.env = env
    this.terrain.resetDeposits()
    this.random = mulberry32(4817)
    this.budgets = FORMATION_EVENTS[type.id].map(() => 0)
    this.lavaEvents = lavaEpisodes(type.id)
    this.lavaBuilt = this.lavaEvents.map(() => false)
    for (const e of FORMATION_EVENTS[type.id]) {
      if (e.process === 'extrusion') {
        const size = type.profile.radius * .19
        const x = Math.cos(e.angle) * size, z = Math.sin(e.angle) * size
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12),
          new THREE.MeshStandardMaterial({ color: 0x58453a, emissive: 0xc92f08, emissiveIntensity: .1, roughness: 1, flatShading: true }))
        mesh.rotation.set(.2, e.angle, .15)
        this.group.add(mesh)
        this.extrusions.push({ mesh, event: e, x, z, size })
      }
    }
    if (type.id === 'maar') {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.MeshBasicMaterial({
        color: 0x4796ba, transparent: true, opacity: .14, depthTest: false, depthWrite: false,
      }))
      mesh.scale.set(type.profile.crater * 1.25, 110, type.profile.crater * .85)
      mesh.position.set(0, this.terrain.renderedHeight(0, 0) - 170, 0)
      mesh.renderOrder = 6
      this.groundwater = mesh
      this.group.add(mesh)
    }
    const smoke = this.smoke.material as THREE.ShaderMaterial
    smoke.uniforms.uColor.value.set(type.id === 'maar' || type.id === 'submarine' ? 0xc7d5d6 : 0x81766c)
    this.group.visible = true
  }

  private vent(event: FormationEvent) {
    const z = event.vent * this.type.profile.radius
    const x = this.type.id === 'fissure' ? fissureTrace(z) : 0
    return { x, z, y: this.terrain.renderedHeight(x, z) }
  }

  /** Route through the lowest connected spill on the visible current surface. */
  private routeFlow(event: FormationEvent): { x: number; z: number }[] {
    return spillRoute((x, z) => this.terrain.renderedHeight(x, z),
      this.vent(event), this.type.profile.radius * .64)
  }

  private makePool(event: LavaEpisode): Flow {
    const source = this.vent(event)
    const height = (x: number, z: number) => this.terrain.renderedHeight(x, z)
    const broad = event.start >= .12
    const size = formationSheetSize(event.start, this.type.profile.radius)
    const reach = broad ? size.reach : this.type.profile.radius * (.10 + event.start * .13)
    const trunk = broad ? spillRoute(height, source, reach) : undefined
    const channel = trunk ? trunk.slice(0, Math.max(2, Math.ceil(trunk.length * .25)))
      : poolFeeder(height, source, reach)
    const seed = channel[channel.length - 1]
    const sheet = trunk ? sheetFootprint(height, trunk, size.width) : undefined
    const planOrigin = sheet?.origin ?? seed
    const origin = { ...planOrigin, y: height(planOrigin.x, planOrigin.z) }
    const radius = sheet?.radius ?? reach * .72
    const depth = Math.max(8, Math.min(32, this.type.profile.height * .012))
    const poolOutlet = trunk ?? spillRoute(height, origin, radius)
    const footprint = sheet?.footprint ?? poolFootprint(height, origin, radius, depth)
    const positions: number[] = [], uvs: number[] = [], indices: number[] = []
    const center: { x: number; z: number }[] = []
    const { n, cells, point } = footprint
    for (let i = 0; i < n * n; i++) {
      const p = point(i)
      positions.push(p.x, 0, p.z)
      uvs.push((i % n) / (n - 1), Math.floor(i / n) / (n - 1))
      // Sparse splats keep overlapping pool deposits bounded and affordable.
      if (cells[i] && i % 9 === 0) center.push(p)
    }
    for (let z = 0; z < n - 1; z++) for (let x = 0; x < n - 1; x++) {
      const a = z * n + x, b = a + 1, c = a + n, d = c + 1
      if (cells[a] && cells[b] && cells[c]) indices.push(a, c, b)
      if (cells[b] && cells[c] && cells[d]) indices.push(b, c, d)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(new Float32Array(n * n), 1))
    geometry.setAttribute('aShore', new THREE.Float32BufferAttribute(new Float32Array(n * n).fill(20), 1))
    geometry.setAttribute('aArrival', new THREE.Float32BufferAttribute(footprint.arrival, 1))
    geometry.setAttribute('aCoverage', new THREE.Float32BufferAttribute(Float32Array.from(cells), 1))
    geometry.setIndex(indices); geometry.computeVertexNormals()
    const u = {
      ...THREE.UniformsLib.fog,
      uTime: { value: 0 }, uHeat: { value: 1 }, uReveal: { value: 0 },
      uRadiance: { value: 1 }, uTemperature: { value: 1140 }, uDaylight: { value: 1 },
      uLake: { value: 1 }, uSeed: { value: event.start * 31 },
      uFade: { value: 1 }, uLevel: { value: origin.y }, uPonded: { value: 0 },
      uMaxDepth: { value: Math.min(6, depth * .25) },
      uSheet: { value: broad ? 1 : 0 },
      tForestGround: { value: this.terrain.forestSurfaceTexture },
    }
    const material = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
      fog: true,
      vertexShader: lavaVertex
        .replace('void main()', `${FOREST_GROUND_GLSL}\nuniform float uLevel;\nuniform float uPonded;\nuniform float uMaxDepth;\nattribute float aArrival;\nattribute float aCoverage;\nvarying float vArrival;\nvarying float vCoverage;\nvoid main()`)
        .replace('vec3 p = position;', `vec3 p = position;
          vArrival=aArrival;
          vCoverage=aCoverage;
          float bed=forestGroundAt(p.xz).x;
          // Shallow batches flatten only as far as their local thickness
          // permits. A falling flank can never become a suspended plane.
          p.y=bed+min(max(uLevel-bed,0.0),uMaxDepth)*uPonded+1.0;`)
        .replace('if (uLake > 0.5) {', 'if (false) {'),
      fragmentShader: lavaFragment
        .replace('uniform float uSeed;', `uniform float uSeed;\nuniform float uFade;\nuniform float uLevel;\nuniform float uPonded;\nuniform float uMaxDepth;\nuniform float uSheet;\nvarying float vArrival;\nvarying float vCoverage;\n${FOREST_GROUND_GLSL}`)
        // Flat pool normals are known exactly. Derivatives after a divergent
        // shoreline discard are undefined and can inject NaNs into HDR bloom.
        .replace('if (uLake > 0.5) {', 'if (false) {')
        .replace('vec3 n = vSurfaceNormal * inversesqrt(max(dot(vSurfaceNormal, vSurfaceNormal), 1e-12));', 'vec3 n = vec3(0.0, 1.0, 0.0);')
        // Edifice uplift must not scan vertically through the noise field and
        // replace every bright crack at once.
        .replace('vec3 p = (vSurface - drift) * 0.055;',
          'vec3 p = (vec3(vSurface.x,0.0,vSurface.z) - drift) * 0.055;')
        .replace('gl_FragColor = vec4(col, 1.0);', `
          float bed=forestGroundAt(vSurface.xz).x;
          // Enforce support per fragment as well as per vertex: even a triangle
          // straddling a newly cut mouth edge must not bridge empty air.
          float gap=vSurface.y-bed;
          float support=1.0-smoothstep(uMaxDepth+1.0,uMaxDepth+2.0,gap);
          // The connected emplacement footprint is already baked into the
          // terrain-face geometry. Do not re-cut it against a moving liquid
          // level: edifice uplift used to erase glowing lava and then expose it
          // again, bypassing the cooling/black-crust lifecycle entirely.
          // Travel time through connected low cells, not a simultaneous
          // circular alpha reveal. The feeder reaches the pool before it fills.
          float front=uReveal;
          float edge=1.0-smoothstep(max(0.0,front-.08),max(.001,front),vArrival);
          edge*=mix(1.0-smoothstep(.46,.5,length(vUv-.5)),1.0,uSheet);
          edge*=smoothstep(.15,.85,vCoverage);
          float alpha=uFade*support*edge;
          if(alpha<.001)discard;
          gl_FragColor = vec4(col, alpha);`),
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = formationLayerOrder(event.start)
    this.group.add(mesh)
    // Open batches must conform to the actual terrain faces, not bridge a
    // steep mouth edge between coarse grid vertices. Build intersections in
    // the same bounded incremental preparation path used for stream ribbons.
    const preparation = this.poolTerrainGeometry(origin, radius, footprint)
    const feeder = channel.length > 1 ? this.makeFlow(event, channel, true) : undefined
    return { mesh, event, u, frozen: false, center, poolDepth: depth, poolOutlet,
      preparation, poolOrigin: broad ? source : seed, feeder, clock: feeder?.clock ?? {} }
  }

  private *poolTerrainGeometry(origin: { x: number; z: number }, radius: number,
    footprint: ReturnType<typeof poolFootprint>): Generator<void, THREE.BufferGeometry> {
    const positions: number[] = [], uvs: number[] = [], arrival: number[] = [], coverage: number[] = []
    let tick = 0
    for (const triangle of this.terrain.iterateSurfaceTriangles(
      origin.x - radius, origin.z - radius, origin.x + radius, origin.z + radius)) {
      if (++tick % 96 === 0) yield
      const x = (triangle[0].x + triangle[1].x + triangle[2].x) / 3
      const z = (triangle[0].z + triangle[1].z + triangle[2].z) / 3
      const u = (x - origin.x) / (radius * 2) + .5
      const v = (z - origin.z) / (radius * 2) + .5
      if (u < 0 || u > 1 || v < 0 || v > 1) continue
      const ix = Math.round(u * (footprint.n - 1)), iz = Math.round(v * (footprint.n - 1))
      // Retain a one-cell halo so the interpolated contour can cut through
      // triangles; centroid-only inclusion produced a staircase silhouette.
      let nearby = false
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const nx = ix + dx, nz = iz + dz
        if (nx >= 0 && nx < footprint.n && nz >= 0 && nz < footprint.n &&
          footprint.cells[nz * footprint.n + nx]) nearby = true
      }
      if (!nearby) continue
      for (const p of triangle) {
        positions.push(p.x, p.y, p.z)
        const pu = (p.x - origin.x) / (radius * 2) + .5
        const pv = (p.z - origin.z) / (radius * 2) + .5
        uvs.push(pu, pv)
        arrival.push(sampleFootprint(footprint.arrival, footprint.n, pu, pv))
        coverage.push(sampleFootprint(footprint.cells, footprint.n, pu, pv))
      }
    }
    const geometry = new THREE.BufferGeometry()
    const count = positions.length / 3
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(new Float32Array(count), 1))
    geometry.setAttribute('aShore', new THREE.Float32BufferAttribute(new Float32Array(count).fill(20), 1))
    geometry.setAttribute('aArrival', new THREE.Float32BufferAttribute(arrival, 1))
    geometry.setAttribute('aCoverage', new THREE.Float32BufferAttribute(coverage, 1))
    geometry.computeVertexNormals()
    return geometry
  }

  /** Ribbon of varying half-width laid along a routed centreline; the vertex
   * shader lifts it onto the live ground, so only the plan view is fixed here. */
  private flowRibbon(center: { x: number; z: number }[], width: number): THREE.BufferGeometry {
    const positions: number[] = [], uvs: number[] = [], indices: number[] = []
    const across = 6
    const n = center.length
    if (n < 2) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute([], 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2))
      g.setAttribute('aPhase', new THREE.Float32BufferAttribute([], 1))
      g.setAttribute('aShore', new THREE.Float32BufferAttribute([], 1))
      return g
    }
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1)
      const prev = center[Math.max(0, i - 1)], next = center[Math.min(n - 1, i + 1)]
      let tx = next.x - prev.x, tz = next.z - prev.z
      const tl = Math.hypot(tx, tz) || 1
      tx /= tl; tz /= tl
      const nx = -tz, nz = tx
      // Broad at the source, narrowing distally, with a ragged cooled margin.
      const edge = .55 + .45 * Math.abs(Math.sin(t * 11 + 1))
      const half = width * edge * (.45 + .55 * Math.sqrt(t))
      for (let j = 0; j <= across; j++) {
        const offset = (j / across * 2 - 1) * half
        positions.push(center[i].x + nx * offset, 0, center[i].z + nz * offset)
        uvs.push(j / across, t)
        if (i && j) {
          const a = (i - 1) * (across + 1) + j - 1, b = i * (across + 1) + j - 1
          indices.push(a, b + 1, b, a, a + 1, b + 1)
        }
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    const count = positions.length / 3
    geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(new Float32Array(count), 1))
    geometry.setAttribute('aShore', new THREE.Float32BufferAttribute(new Float32Array(count), 1))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    return geometry
  }

  private makeFlow(event: FormationEvent, center: { x: number; z: number }[], feedOnly = false): Flow {
    const width = this.type.profile.radius * (feedOnly ? .004 : this.type.id === 'shield' ? .05 : .03)
    const ribbon = this.flowRibbon(center, width)
    // Split at terrain edges: sampling only ribbon vertices bridges ridges,
    // allowing the ground to intermittently occlude an otherwise active flow.
    const preparation = drapeGeometrySteps(ribbon, (a, b, c, d) => this.terrain.iterateSurfaceTriangles(a, b, c, d), 2)
    const geometry = ribbon
    const u = {
      ...THREE.UniformsLib.fog,
      uTime: { value: 0 }, uHeat: { value: 1 }, uReveal: { value: 0 },
      uRadiance: { value: 1 }, uTemperature: { value: 1140 }, uDaylight: { value: 1 },
      uLake: { value: 0 }, uSeed: { value: event.angle },
      tForestGround: { value: this.terrain.forestSurfaceTexture },
      uLift: { value: feedOnly ? 1.5 : Math.max(3, this.type.profile.height * .004) },
      uFrozen: { value: 0 }, uFade: { value: 1 },
    }
    const material = new THREE.ShaderMaterial({
      uniforms: u, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
      fog: true,
      vertexShader: lavaVertex
        .replace('void main()', `${FOREST_GROUND_GLSL}\nuniform float uLift;\nuniform float uFrozen;\nvoid main()`)
        .replace('vec3 p = position;', 'vec3 p = position;\np.y=max(position.y,forestGroundAt(p.xz).x)+uLift;'),
      // uFade lets a stream dissolve into the ground as it cools, rather than
      // being buried by the growing edifice and vanishing abruptly.
      fragmentShader: lavaFragment
        .replace('uniform float uSeed;', 'uniform float uSeed;\nuniform float uFade;')
        .replace('gl_FragColor = vec4(col, 1.0);', 'gl_FragColor = vec4(col, uFade);')
        .replace('vec3 n = vSurfaceNormal * inversesqrt(max(dot(vSurfaceNormal, vSurfaceNormal), 1e-12));',
          'vec3 surfaceCross=cross(dFdx(vSurface),dFdy(vSurface));vec3 n=surfaceCross*inversesqrt(max(dot(surfaceCross,surfaceCross),1e-12));if(n.y<0.0)n=-n;'),
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = formationLayerOrder(event.start, feedOnly)
    mesh.frustumCulled = false
    mesh.visible = false
    this.group.add(mesh)
    return { mesh, event, u, frozen: false, center, preparation, feedOnly, clock: {} }
  }

  private prepareRockFootprint(flow: Flow) {
    const geometry = flow.mesh.geometry, pos = geometry.getAttribute('position')
    const arrival = geometry.getAttribute('aArrival'), coverage = geometry.getAttribute('aCoverage')
    const uv = geometry.getAttribute('uv')
    const samples = new Map<number, number>()
    for (let i = 0; i < pos.count; i++) {
      if (coverage && coverage.getX(i) < .15) continue
      const id = this.terrain.surfaceVertexIndex(pos.getX(i), pos.getZ(i))
      const t = clamp(arrival ? arrival.getX(i) : uv.getY(i), 0, 1)
      samples.set(id, Math.min(samples.get(id) ?? 1, t))
    }
    flow.rockSamples = [...samples].map(([id, arrival]) => ({ id, arrival })).sort((a, b) => a.arrival - b.arrival)
    flow.rockCursor = 0
    const triangles: { index: number; arrival: number }[] = []
    for (let i = 0; i + 2 < pos.count; i += 3) {
      if (coverage && Math.max(coverage.getX(i), coverage.getX(i + 1), coverage.getX(i + 2)) < .15) continue
      const at = (j: number) => clamp(arrival ? arrival.getX(j) : uv.getY(j), 0, 1)
      triangles.push({ index: i, arrival: Math.max(at(i), at(i + 1), at(i + 2)) })
    }
    flow.rockTriangles = triangles.sort((a, b) => a.arrival - b.arrival)
    flow.triangleCursor = 0
  }

  private emitLavaFume(flow: Flow) {
    if (this.puffs.length >= 512) return
    const geometry = flow.mesh.geometry, pos = geometry.getAttribute('position')
    const arrival = geometry.getAttribute('aArrival'), coverage = geometry.getAttribute('aCoverage')
    const uv = geometry.getAttribute('uv')
    for (let attempt = 0; attempt < 10 && pos.count; attempt++) {
      const i = Math.floor(this.random() * pos.count)
      if (coverage && coverage.getX(i) < .5) continue
      if ((arrival ? arrival.getX(i) : uv.getY(i)) > flow.u.uReveal.value - .03) continue
      const x = pos.getX(i), z = pos.getZ(i)
      this.puffs.push({ x, z, y: this.terrain.renderedHeight(x, z) + 8,
        vx: 6 + this.random() * 10, vz: -4 + this.random() * 8,
        age: 0, life: 5 + this.random() * 2, size: 30 + this.random() * 25, bubble: false, fume: true })
      return
    }
  }

  private spawn(event: FormationEvent) {
    const random = this.random
    const vent = this.vent(event)
    const angle = random() * Math.PI * 2
    const kind = event.process
    const radius = this.type.profile.radius
    const fall = kind === 'extrusion'
    const pillow = kind === 'pillow'
    const jet = kind === 'lava' || kind === 'tephra'
      ? formationJetShape(kind, this.type.id, radius, this.type.profile.crater, this.type.profile.height, random) : null
    const distance = jet ? jet.distance
      : kind === 'steam-blast' ? this.type.profile.crater * (1.1 + random() * 1.5)
      : radius * (pillow ? .08 + random() * .7 : fall ? .45 + random() * .6 : .16 + random() * .75)
    const sourceRadius = jet ? Math.max(3, this.type.profile.crater * .025) * Math.sqrt(random()) : 0
    const sourceAngle = random() * Math.PI * 2
    const x0 = fall ? Math.cos(angle) * radius * .25 : vent.x + Math.cos(sourceAngle) * sourceRadius
    const z0 = fall ? Math.sin(angle) * radius * .25 : vent.z + Math.sin(sourceAngle) * sourceRadius
    const particle: Clast = {
      kind, x0, z0, y0: this.terrain.renderedHeight(x0, z0) + (fall ? 30 : 12),
      x1: vent.x + Math.cos(angle) * distance, z1: vent.z + Math.sin(angle) * distance,
      age: 0, flight: pillow ? .6 : fall ? 1.8 : 1.1 + random() * .7,
      peak: jet ? jet.peak
        : kind === 'steam-blast' ? 120 + random() * 220 : fall || pillow ? 0 : this.type.profile.height * (.25 + random() * .45) + 100,
      size: jet ? jet.size : pillow ? radius * (.008 + random() * .009) : fall ? 16 + random() * 25 : 8 + random() * 16,
      spin: random() * 8,
    }
    if (this.particles.length < this.capacity) this.particles.push(particle)
    if (pillow) {
      particle.x0 = particle.x1
      particle.z0 = particle.z1
      if (this.env.water && vent.y < this.env.seaLevel - 20) {
        this.addPuff(vent.x, vent.z, vent.y, 0, 0, true)
      } else this.addPuff(vent.x, vent.z, vent.y, 20, 20, false)
    }
    if (kind === 'steam-blast' || (kind === 'tephra' && this.type.id === 'caldera')) {
      const speed = kind === 'steam-blast' ? 240 + random() * 250 : 450 + random() * 350
      this.addPuff(vent.x, vent.z, vent.y, Math.cos(angle) * speed, Math.sin(angle) * speed, false)
    }
  }

  private addPuff(x: number, z: number, y: number, vx: number, vz: number, bubble: boolean) {
    if (this.puffs.length >= 512) return
    this.puffs.push({ x, z, y, vx, vz, bubble, age: 0, life: bubble ? 4 : 5,
      size: bubble ? 9 : 80 + this.random() * 90 })
  }

  private makeRoof() {
    // Separate pieces of the actual pre-collapse roof, with side faces. These
    // drop as rigid blocks along a ring fault, rather than inflating a bowl.
    const radius = this.type.profile.crater
    for (let sector = 0; sector < 12; sector++) {
      const angle = sector / 12 * Math.PI * 2
      const x = Math.cos(angle + Math.PI / 12) * radius * .55
      const z = Math.sin(angle + Math.PI / 12) * radius * .55
      const height = this.terrain.renderedHeight(x, z)
      const points: THREE.Vector3[] = []
      points.push(new THREE.Vector3(-x, this.terrain.renderedHeight(0, 0) - height + 5, -z))
      for (let j = 0; j <= 8; j++) {
        const a = angle + (j / 8 * .96 + .02) / 12 * Math.PI * 2
        const px = Math.cos(a) * radius * .96, pz = Math.sin(a) * radius * .96
        points.push(new THREE.Vector3(px - x, this.terrain.renderedHeight(px, pz) - height + 5, pz - z))
      }
      const verts: number[] = []
      const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => verts.push(...a.toArray(), ...b.toArray(), ...c.toArray())
      for (let j = 1; j < points.length - 1; j++) push(points[0], points[j + 1], points[j])
      for (let j = 0; j < points.length; j++) {
        const a = points[j], b = points[(j + 1) % points.length]
        const c = b.clone().add(new THREE.Vector3(0, -120, 0)), d = a.clone().add(new THREE.Vector3(0, -120, 0))
        push(a, b, c); push(a, c, d)
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
      geometry.computeVertexNormals()
      const material = new THREE.MeshStandardMaterial({ color: 0x615749, roughness: 1, flatShading: true, side: THREE.DoubleSide })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(x, height, z)
      this.group.add(mesh)
      this.roof.push({ mesh, x, z, height, angle })
    }
  }

  update(progress: number, dt: number, time: number, pointScale: number) {
    this.flowDischarge = 0
    this.surfaceHeat = 0
    if (!this.type || !this.group.visible) return
    const events = FORMATION_EVENTS[this.type.id]
    // Build each lava stream the instant its event opens, routed on the surface
    // as it stands then; later streams therefore stack on the growing edifice.
    const lavaEvents = this.lavaEvents ?? []
    for (let i = 0; i < lavaEvents.length; i++) {
      const e = lavaEvents[i]
      if (e.process === 'lava' && progress >= e.start - .035 && !this.lavaBuilt[i]) {
        this.lavaBuilt[i] = true
        const flow = e.pooling ? this.makePool(e) : this.makeFlow(e, this.routeFlow(e))
        if (flow.feeder) this.flows.push(flow.feeder)
        this.flows.push(flow)
      }
    }
    for (let i = 0; i < events.length; i++) {
      const e = events[i], local = eventProgress(e, progress)
      if (progress < e.start || progress >= e.end || e.process === 'collapse' || e.process === 'fracture' || e.process === 'resurgence') continue
      const rate = formationClastRate(e.process, this.type.id)
      this.budgets[i] += dt * rate * (e.process === 'lava' ? .6 : .4 + .6 * Math.sin(local * Math.PI) ** 2)
      for (let n = 0; n < 20 && this.budgets[i] >= 1; n++, this.budgets[i]--) this.spawn(e)
    }
    for (const flow of this.flows) {
      // Resolve terrain intersections incrementally ahead of the episode;
      // never pause the animation to build a whole conforming ribbon at once.
      if (flow.preparation) {
        const deadline = performance.now() + 3
        do {
          const next = flow.preparation.next()
          if (next.done) {
            flow.mesh.geometry.dispose()
            flow.mesh.geometry = next.value
            flow.preparation = undefined
            this.prepareRockFootprint(flow)
            break
          }
        } while (performance.now() < deadline)
      }
    }
    const pending = new Set(this.flows.filter(f => f.preparation).map(f => f.clock))
    for (const flow of this.flows) {
      if (flow.preparation || flow.clock && pending.has(flow.clock)) {
        flow.mesh.visible = false
        continue
      }
      const life = displayedFlowLifecycle(flow.event.start, flow.event.end, progress, time, flow.clock ??= {})
      // Accumulate relief in small increments while the batch is emplaced.
      // Committing a whole capped deposit at once used to jump the ground
      // beneath the next pool by tens of metres at episode boundaries.
      const deposited = smoothstep(.2, 1, eventProgress(flow.event, life.progress))
      const increment = deposited - (flow.deposited ?? 0)
      if (!flow.feedOnly && (increment > .002 || deposited >= 1 && !flow.frozen)) {
        const width = this.type.profile.radius * (this.type.id === 'shield' ? .05 : .03)
        for (const pt of flow.center) this.terrain.addDeposit(pt.x, pt.z, 9 * increment, width * 1.5)
        flow.deposited = deposited
        flow.frozen = deposited >= 1
      }
      flow.mesh.visible = progress >= flow.event.start && life.fade > 0
      if (progress < flow.event.start || life.fade <= 0 && flow.frozen) continue
      // Linear reveal: the depositional front advances with the event itself.
      const previousReveal = flow.u.uReveal.value
      flow.u.uReveal.value = flow.feedOnly ? Math.min(1, life.reveal / .3)
        : flow.poolDepth && flow.feeder ? smoothstep(.2, 1, life.reveal) : life.reveal
      flow.u.uHeat.value = life.heat
      if (flow.mesh.visible) {
        this.flowDischarge = Math.max(this.flowDischarge, clamp((flow.u.uReveal.value - previousReveal) / Math.max(0.001, dt) * 4, 0, 1))
        this.surfaceHeat = Math.max(this.surfaceHeat, life.heat * Math.sqrt(clamp(flow.u.uReveal.value, 0, 1)))
      }
      // After cooling to a black crust, the stream dissolves into the ground
      // (paired with the deposit relief lifting the terrain beneath it).
      flow.u.uFade.value = life.fade
      const ids: number[] = []
      if (flow.rockSamples) {
        let cursor = flow.rockCursor ?? 0
        while (cursor < flow.rockSamples.length &&
          (flow.rockSamples[cursor].arrival <= flow.u.uReveal.value - .015 || flow.u.uReveal.value >= .999)) {
          ids.push(flow.rockSamples[cursor++].id)
        }
        flow.rockCursor = cursor
        this.terrain.markLavaRockVertices(ids)
      }
      if (flow.rockTriangles) {
        let cursor = flow.triangleCursor ?? 0
        const triangles: number[] = []
        while (cursor < flow.rockTriangles.length &&
          (flow.rockTriangles[cursor].arrival <= flow.u.uReveal.value - .015 || flow.u.uReveal.value >= .999))
          triangles.push(flow.rockTriangles[cursor++].index)
        flow.triangleCursor = cursor
        this.terrain.markLavaRockGeometry(flow.mesh.geometry, triangles)
      }
      flow.fumeBudget = (flow.fumeBudget ?? 0) + dt * lavaFumeRate(life.heat, life.fade, !!flow.poolDepth)
      for (let i = 0; i < 2 && flow.fumeBudget >= 1; i++, flow.fumeBudget--) this.emitLavaFume(flow)
      // Stop surface advection as the crust solidifies.
      if (life.heat > 0) flow.u.uTime.value = time
      if (flow.poolDepth) {
        const vent = flow.poolOrigin ?? this.vent(flow.event)
        const surface = poolSurfaceState((x, z) => this.terrain.renderedHeight(x, z),
          vent, flow.poolOutlet ?? [], flow.poolDepth, life.reveal)
        flow.u.uLevel.value = surface.level
        flow.u.uPonded.value = surface.ponded
      }
      // Keep the visual crust attached to the live terrain throughout cooling.
      // Fill connected hollows to the downstream spill head, not up the wall.
      let head = -Infinity
      const heads = flow.center.map(() => 0)
      for (let i = flow.center.length - 1; i >= 0; i--) {
        const p = flow.center[i]
        head = Math.max(head, this.terrain.renderedHeight(p.x, p.z))
        heads[i] = head
      }
      const pos = flow.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
      const uv = flow.mesh.geometry.getAttribute('uv')
      if (!flow.poolDepth && uv && heads.length >= 2) {
        for (let i = 0; i < pos.count; i++) {
          const t = clamp(uv.getY(i), 0, 1) * (heads.length - 1)
          const j = Math.min(heads.length - 2, Math.floor(t))
          const h = heads[j] + (heads[j + 1] - heads[j]) * (t - j)
          pos.setY(i, h)
        }
        pos.needsUpdate = true
      }
    }
    for (const lobe of this.extrusions) {
      const local = eventProgress(lobe.event, progress)
      lobe.mesh.visible = progress >= lobe.event.start && progress < lobe.event.end + .09
      const growth = smoothstep(0, .8, local)
      const weld = 1 - smoothstep(lobe.event.end, lobe.event.end + .09, progress)
      lobe.mesh.scale.set(lobe.size * (.45 + .55 * growth), lobe.size * (.25 + .8 * growth) * weld, lobe.size * (.7 + .3 * growth))
      lobe.mesh.position.set(lobe.x, this.terrain.renderedHeight(lobe.x, lobe.z) - lobe.size * .22, lobe.z)
      lobe.mesh.material.emissiveIntensity = .2 * (1 - local)
      if (lobe.mesh.visible) {
        this.flowDischarge = Math.max(this.flowDischarge, (1 - local) * 0.7)
        this.surfaceHeat = Math.max(this.surfaceHeat, 1 - local)
      }
    }
    if (this.groundwater) this.groundwater.visible = progress > .03 && progress < .78
    if (this.type.id === 'caldera' && progress >= .58 && !this.roof.length) this.makeRoof()
    for (const block of this.roof) {
      block.mesh.position.y = this.terrain.renderedHeight(block.x, block.z) + 5
      block.mesh.rotation.z = Math.sin(block.angle) * smoothstep(.59, .82, progress) * .055
      block.mesh.visible = progress < .88
    }
    this.updateClasts(dt)
    this.updatePuffs(dt, pointScale)
    // Audio follows the visible plumes: smooth the live puff population.
    const target = Math.min(1, this.puffs.length / 48)
    this.smokeActivity += (target - this.smokeActivity) * Math.min(1, dt * 2)
  }

  private updateClasts(dt: number) {
    let count = 0
    let lightWeight = 0
    this.clastLightPosition.set(0, 0, 0)
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const c = this.particles[i]
      c.age += dt
      const pillow = c.kind === 'pillow'
      if (c.age > (pillow ? 16 : c.flight + 1.4)) { this.particles.splice(i, 1); continue }
      const t = clamp(c.age / c.flight, 0, 1)
      const x = c.x0 + (c.x1 - c.x0) * t, z = c.z0 + (c.z1 - c.z0) * t
      const ground = this.terrain.renderedHeight(x, z)
      const target = this.terrain.renderedHeight(c.x1, c.z1)
      // Exact endpoints with a ballistic parabola in accelerated display time.
      // Talus instead rolls down the actual changing surface.
      const y = pillow ? ground + c.size * .35
        : c.kind === 'extrusion' ? ground + c.size * .6
          : Math.max(ground + c.size * .4, c.y0 * (1 - t) + target * t + 4 * c.peak * t * (1 - t))
      const size = c.size * (pillow ? smoothstep(0, .55, c.age) : 1 - smoothstep(c.flight + .5, c.flight + 1.4, c.age))
      const heat = formationClastHeat(c.kind, c.age, c.flight)
      this.dummy.position.set(x, y, z)
      this.dummy.rotation.set(c.spin + t * 4, c.spin * .8, t * 5)
      this.dummy.scale.set(size * (pillow ? 1.35 : 1), size * (pillow ? .6 : .8), size)
      if ((c.kind === 'lava' || c.kind === 'tephra') && t < 1) {
        // Molten spatter stretches along its flight, with irregular crusted
        // silhouettes. It is not an upright faceted ball.
        this.jetDirection.set(c.x1-c.x0, target-c.y0+4*c.peak*(1-2*t), c.z1-c.z0).normalize()
        this.dummy.quaternion.setFromUnitVectors(this.jetAxis, this.jetDirection)
        this.dummy.scale.set(size*.75, size*(1.2+heat*.55), size*.8)
        const weight = heat * heat
        this.clastLightPosition.addScaledVector(this.dummy.position, weight)
        lightWeight += weight
      }
      this.dummy.updateMatrix()
      this.clasts.setMatrixAt(count, this.dummy.matrix)
      this.color.setRGB(.12 + heat * .42, .09 + heat * .08, .065)
      this.clasts.setColorAt(count, this.color)
      this.heat.setX(count, heat)
      count++
    }
    this.clasts.count = count
    this.clasts.instanceMatrix.needsUpdate = true
    if (this.clasts.instanceColor) this.clasts.instanceColor.needsUpdate = true
    this.heat.needsUpdate = true
    this.clastLightPower = Math.min(1, lightWeight / 90)
    if (lightWeight > 0) this.clastLightPosition.divideScalar(lightWeight)
  }

  private updatePuffs(dt: number, pointScale: number) {
    let count = 0
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i]
      p.age += dt
      if (p.age > p.life) { this.puffs.splice(i, 1); continue }
      p.x += p.vx * dt; p.z += p.vz * dt
      if (p.fume) p.y = Math.max(p.y + dt * 28, this.terrain.renderedHeight(p.x, p.z) + 12)
      const y = p.fume ? p.y : p.bubble ? Math.min(this.env.seaLevel, p.y + p.age * 180)
        : Math.max(p.y, this.terrain.renderedHeight(p.x, p.z)) + p.size * .22 + p.age * 24
      this.puffPositions.set([p.x, y, p.z], count * 3)
      this.puffSizes[count] = p.size * (1 + p.age * (p.bubble ? .1 : .7))
      this.puffAlphas[count] = p.fume
        ? .16 * smoothstep(0, .55, p.age) * (1 - smoothstep(p.life * .4, p.life, p.age))
        : (1 - p.age / p.life) * (p.bubble ? .5 : .55)
      count++
    }
    this.smoke.geometry.setDrawRange(0, count)
    for (const name of ['position', 'aSize', 'aAlpha']) this.smoke.geometry.getAttribute(name).needsUpdate = true
    ;(this.smoke.material as THREE.ShaderMaterial).uniforms.uPointScale.value = pointScale
  }

  finish() {
    // A late-prepared layer must finish its visible cooling cycle. Do not
    // force it black just because the geological growth clock reached one.
    this.particles = this.particles.filter(c => c.kind === 'pillow')
    for (const c of this.particles) c.age = 2
    this.updateClasts(0)
    this.puffs = this.puffs.filter(p => p.fume)
    for (const block of this.roof) block.mesh.visible = false
    for (const lobe of this.extrusions) lobe.mesh.visible = false
    if (this.groundwater) this.groundwater.visible = false
  }

  setDaylight(daylight: number) {
    this.daylightUniform.value = daylight
    linkDaylight(this.smoke, this.daylightUniform)
    let index = 0
    for (const light of this.lights) light.intensity = 0
    for (const source of this.heatSources) source.power = 0
    for (const flow of this.flows) {
      const thermal = lavaRadiance(flow.u.uHeat.value)
      flow.u.uRadiance.value = thermal.power
      flow.u.uTemperature.value = thermal.celsius
      flow.u.uDaylight.value = daylight
      if (!flow.mesh.visible || thermal.power < .01 || index >= this.lights.length || !flow.center.length) continue
      const source = this.heatSources[index]
      const light = this.lights[index++]
      const point = flow.center[Math.floor(clamp(flow.u.uReveal.value * .6, 0, 1) * (flow.center.length - 1))]
      light.position.set(point.x, this.terrain.renderedHeight(point.x, point.z) + 30, point.z)
      light.intensity = thermal.power * flow.u.uFade.value * 1.5e5
      source.position.copy(light.position)
      source.power = thermal.power * flow.u.uFade.value
      source.radius = Math.max(50, this.type.profile.radius * .03)
    }
    if (this.group.visible && this.clastLightPower > .001 && index < this.lights.length) {
      const light = this.lights[index], source = this.heatSources[index]
      light.position.copy(this.clastLightPosition)
      light.intensity = this.clastLightPower * 2e5
      source.position.copy(light.position)
      source.power = this.clastLightPower
      source.radius = Math.max(75, this.type.profile.crater * .35)
    }
  }

  clear() {
    this.flowDischarge = 0
    this.surfaceHeat = 0
    for (const light of this.lights) light.intensity = 0
    for (const source of this.heatSources) source.power = 0
    this.clastLightPower = 0
    this.group.visible = false
    for (const mesh of [...this.flows.map(f => f.mesh), ...this.roof.map(b => b.mesh), ...this.extrusions.map(l => l.mesh), ...(this.groundwater ? [this.groundwater] : [])]) {
      this.group.remove(mesh)
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    this.flows = []; this.roof = []; this.extrusions = []; this.groundwater = null; this.particles = []; this.puffs = []
    this.smokeActivity = 0
    this.clasts.count = 0
    this.smoke.geometry.setDrawRange(0, 0)
  }

  dispose() {
    this.clear()
    this.clasts.geometry.dispose()
    ;(this.clasts.material as THREE.Material).dispose()
    this.clasts.dispose()
    this.smoke.geometry.dispose()
    ;(this.smoke.material as THREE.Material).dispose()
    for (const light of this.lights) light.dispose()
  }
}
