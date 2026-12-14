import * as THREE from 'three'
import { calderaEruption, calderaVentSites, calderaBoundaryPoint } from '../sim/calderaSequence'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { EnvironmentDef, Params, VolcanoType, VolcanoKind } from '../sim/data'
import { ENV_BY_ID, TYPE_BY_ID } from '../sim/data'
import { demSpan, loadDems, installDemDetail, demTile } from '../sim/dem'
import type { SiteResult, SiteRequest, FinishedLandscape } from './site.worker'
import { stageGeometry } from './siteBuffers'
import { loadTerrainAO } from '../sim/terrainAO'
import { loadCraterSurvey, currentCraterSurvey } from '../sim/craterSurvey'
import { landCoverAt, loadLandCover, getLandCoverTile } from '../sim/landcover'
import { computeDerived, type Derived } from '../sim/physics'
import { activeFissures, eruptionRiftTime, fieldAt, fractureLines } from '../sim/fissure'
import { RiftMelt } from './riftMelt'
import { columbiaVents } from './columbia'
import type { Phase, Quality } from '../sim/store'
import { clamp, smoothstep } from '../lib/noise'
import type { GlassPanel } from '../lib/glassPanels'
import { AssetLibrary } from './textures'
import { Terrain } from './terrain'
import { SkyRig } from './sky'
import { CloudDeck } from './clouds'
import { Water } from './water'
import { PillowFlows } from './pillowFlows'
import { Plume } from './plume'
import { BlastCloud } from './blastCloud'
import { TerrainFragments } from './terrainFragments'
import { Forest } from './forest'
import { Landscape } from './landscape'
import { LavaSystem } from './lava'
import { AshFall, Pyroclastic, Fountains, LavaJet, Debris, Lightning, Shockwave } from './effects'
import { PostFX } from './post'
import { AdaptiveResolution } from './adaptiveResolution'
import { fractureSound, openingBlast, resetVolcanoAudio, updateVolcanoAudio, updateWeatherAudio, weatherThunder } from '../lib/audio'
import type { VolcanoSoundState } from '../lib/volcanoSound'
import { FORMATION_SECONDS } from '../sim/timing'
import { MagmaInterior } from './magmaInterior'
import { chamberInstruments, ChamberInstrumentResponse } from '../sim/chamberInstruments'
import { FormationSystem } from './formation'
import { FORMATION_EVENTS, formationActivity, formationReservoir } from '../sim/formation'
import { WEATHER, solarLighting, type WeatherKind } from '../sim/lighting'
import { WeatherSystem } from './weather'
import { GroundDetail } from './groundDetail'
import { linkDaylight } from './daylight'
import { SmokeLighting } from './smokeLighting'

export interface SceneCallbacks {
  onPhase: (phase: Phase) => void
  onProgress: (progress: number) => void
  onTelemetry: (t: { pressure: number; temperature: number; plume: number; tremor: number; tilt: number; fps: number }) => void
  onEruptionEnd: (runoutKm?:number) => void
  onResolutionScale: (scale: number) => void
}

const DEG = Math.PI / 180

export class VolcanoScene {
  renderer: THREE.WebGLRenderer
  scene = new THREE.Scene()
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  post!: PostFX
  assets!: AssetLibrary
  terrain!: Terrain
  private riftMelt!: RiftMelt
  landscape!: Landscape
  skyRig!: SkyRig
  clouds!: CloudDeck
  water!: Water
  private pillows=new PillowFlows()
  plume!: Plume
  blastCloud!: BlastCloud
  fragments!: TerrainFragments
  interior!: MagmaInterior
  forest!: Forest
  formation!: FormationSystem
  lava!: LavaSystem
  ash!: AshFall
  pyro!: Pyroclastic
  fountains!: Fountains
  jet!: LavaJet
  debris!: Debris
  lightning!: Lightning
  shockwave!: Shockwave
  weather!: WeatherSystem
  groundDetail!: GroundDetail
  private atmosphereDensity = 1
  private atmosphereTint: THREE.Color | null = null
  private readonly projectedSource = new THREE.Vector3()
  private readonly viewSource = new THREE.Vector3()
  private dynamicShadowTime = 0
  private readonly daylightUniform = { value: 1 }
  readonly smokeLighting = new SmokeLighting()
  private lastWeatherStrike = 0

  private clock = new THREE.Timer()
  private time = 0
  private phase: Phase = 'idle'
  private type: VolcanoType
  private env: EnvironmentDef
  private params: Params
  private derived: Derived
  private hour: number
  private quality: Quality = 'cinematic'
  private adaptiveResolution = new AdaptiveResolution()
  private adaptiveEnabled = true
  private qualityPixelRatio = 1
  private formed = false
  private formT = 0
  private erupT = 0
  private erupDur = 36
  private blastFired = false
  private preparingBlast = false

  /** Excavation chunks and the blast-scar delta field for the opening salvo
   * depend only on the finished terrain, so bake them while the scene idles
   * instead of paying for them on the explosion frames. */
  private prewarmBlast() {
    const damage = this.openingDamage()
    if (damage <= this.terrain.blastDamageValue + 0.01) return
    if (this.type.id === 'caldera') {
      this.terrain.prepareBlastField(damage)
      return
    }
    this.fragments.prepare(this.terrain, damage)
    this.fragments.prepareStep(3)
    this.terrain.prepareBlastField(damage)
  }
  private scarStart = 0
  private scarTarget = 0
  private scarFinished = true
  private calderaCurrentsStarted = false
  private intensity = 0
  private ashLevel = 0
  private lavaHeat = 0
  private dimCurrent = 0
  private fps = 60
  private telemetryTimer = 0
  private chamberReadings = new ChamberInstrumentResponse()
  private gaugeBlastAt = -Infinity
  private gaugeLeverAt = -Infinity
  private gaugeBlastStrength = 0
  private pointScale = 1200
  private surfaceAim = new THREE.Vector3()
  private tween: {
    p0: THREE.Vector3
    p1: THREE.Vector3
    t0: THREE.Vector3
    t1: THREE.Vector3
    t: number
    dur: number
    crossing?: number
    startDistance?: number
  } | null = null
  private resizeObserver: ResizeObserver
  private windDir = new THREE.Vector2(0.92, 0.37).normalize()
  private ventY = 0
  private baseY = 0
  private ventUV = new THREE.Vector2(0.5, 0.45)
  private disposed = false
  private started = false
  private roam = false
  private dive = true
  private lookDrag: { id:number; x:number; y:number } | null = null
  private autoOrbit = true
  private showChamber = true
  private keys = new Set<string>()
  private waveT = -1
  private waveStrength = 0
  private shakeOffset = new THREE.Vector3()
  private shadowTerrainVersion = -1
  private shadowForestVersion = -1
  private shadowExtent = -1
  private readonly shadowSunPosition = new THREE.Vector3(Infinity, Infinity, Infinity)
  private readonly shadowSunTarget = new THREE.Vector3(Infinity, Infinity, Infinity)
  private surfaceTimer = 0
  private snowLine = 0

  constructor(
    private canvas: HTMLCanvasElement,
    private callbacks: SceneCallbacks,
    initialType: VolcanoType,
    initialEnv: EnvironmentDef,
    initialParams: Params,
    initialHour: number,
  ) {
    this.type = initialType
    this.snowLine = initialParams.snowLine
    this.env = initialEnv
    this.params = initialParams
    this.hour = initialHour
    this.derived = computeDerived(initialType, initialParams, initialEnv)

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      preserveDrawingBuffer: import.meta.env.DEV,
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(canvas.clientWidth || 1600, canvas.clientHeight || 900)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.6
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.needsUpdate = true

    this.camera = new THREE.PerspectiveCamera(
      45,
      (canvas.clientWidth || 1600) / (canvas.clientHeight || 900),
      15,
      120000,
    )
    this.camera.position.set(16000, 6000, 16000)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.055
    this.controls.rotateSpeed = 0.55
    this.controls.zoomSpeed = 0.72
    this.controls.panSpeed = 0.6
    this.controls.minDistance = 500
    this.controls.maxDistance = 42000
    this.controls.maxPolarAngle = 1.525
    this.controls.minPolarAngle = 0.12
    this.controls.autoRotateSpeed = 0.32
    this.controls.target.set(0, 900, 0)

    canvas.addEventListener('pointerdown', this.cancelTween)
    canvas.addEventListener('pointerdown', this.beginLook, true)
    canvas.addEventListener('pointermove', this.dragLook)
    canvas.addEventListener('lostpointercapture', this.endLook)

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas.parentElement || canvas)
  }

  async init() {
    this.assets = new AssetLibrary(this.renderer)
    await Promise.all([this.assets.init(), loadDems(), loadLandCover(), loadCraterSurvey(), loadTerrainAO()])

    this.scene.fog = new THREE.FogExp2(this.env.fogColor, this.env.fogDensity)
    this.skyRig = new SkyRig(this.renderer, this.scene, this.assets, this.env)
    this.clouds = new CloudDeck(this.assets)
    this.applyCloudCoverage(this.env)
    this.scene.add(this.clouds.mesh)
    this.scene.add(this.clouds.layer)
    this.terrain = new Terrain(this.assets)
    this.scene.add(this.terrain.mesh)
    this.riftMelt=new RiftMelt(this.terrain)
    this.scene.add(this.riftMelt.mesh)
    this.groundDetail = new GroundDetail(this.terrain, this.assets)
    this.scene.add(this.groundDetail.mesh)
    this.weather = new WeatherSystem(this.scene)
    this.setAtmosphere(this.env.weather ?? 'clear', 1, this.env.fogColor)
    this.formation = new FormationSystem(this.terrain)
    this.scene.add(this.formation.group)
    this.landscape = new Landscape(this.terrain, this.assets)
    this.scene.add(this.landscape.group)
    this.forest = new Forest(this.terrain, this.renderer)
    try {
      await this.forest.load()
    } catch (error) {
      console.warn('[forest] Tree models unavailable; showing land cover only', error)
    }
    this.scene.add(this.forest.group)

    this.water = new Water(this.assets, this.terrain)
    this.water.linkSky(this.skyRig.sky.material.uniforms)
    this.scene.add(this.water.mesh,this.water.gas.points,this.pillows.mesh,this.pillows.pool)

    this.plume = new Plume(this.assets)
    this.scene.add(this.plume.points)
    this.blastCloud = new BlastCloud(this.assets)
    this.scene.add(this.blastCloud.points)
    this.fragments = new TerrainFragments(this.scene)
    this.interior = new MagmaInterior(this.scene)

    this.lava = new LavaSystem(this.scene, this.assets, this.forest)

    this.ash = new AshFall(this.assets)
    this.scene.add(this.ash.points)
    this.pyro = new Pyroclastic(this.assets, this.terrain)
    this.scene.add(this.pyro.points)
    this.fountains = new Fountains(this.assets)
    this.scene.add(this.fountains.points)
    this.jet = new LavaJet(this.assets)
    this.scene.add(this.jet.points)
    this.scene.add(this.jet.molten)
    this.scene.add(...this.jet.emissionLights)
    this.debris = new Debris(this.scene)
    this.lightning = new Lightning(this.scene)
    this.shockwave = new Shockwave(this.scene)
    linkDaylight(this.water.mesh, this.daylightUniform)
    for (const object of [this.plume.points, this.blastCloud.points, this.ash.points, this.pyro.points, this.formation.smokeObject]) {
      this.smokeLighting.attach(object)
    }
    this.lava.setSmokeLighting(this.smokeLighting)

    this.post = new PostFX(this.renderer, this.scene, this.camera)
    this.post.atmosphere.sun=this.skyRig.sun
    this.post.rainGlass.setWeather(this.weather.kind)

    this.buildWorld(true)
    // Allocate the comparison depth texture before the first warm-up draw.
    this.updateSun()
    this.resize()
    this.applyQuality()
    this.parkPointLights()
    this.warmupPrograms()

    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
    this.renderer.setAnimationLoop(this.tick)
    this.clock.connect(document)
    this.clock.reset()
  }

  /**
   * three bakes the point-light count into every lit program, so systems that
   * toggle group visibility (formation, lava) would recompile the whole scene
   * at each phase change. Park every point light on a permanent rig: the count
   * is constant for the life of the page and every variant compiles once at boot.
   */
  private parkPointLights() {
    const rig = new THREE.Group()
    rig.name = 'point-light-rig'
    this.scene.add(rig)
    const lights: THREE.PointLight[] = []
    this.scene.traverse(o => {
      if ((o as THREE.PointLight).isPointLight) lights.push(o as THREE.PointLight)
    })
    for (const light of lights) rig.attach(light)
  }

  /**
   * Compile every program (including eruption-only materials) during boot.
   * three compiles a material on first render, so without this the opening
   * explosion frame pays for every new shader at once.
   */
  private warmupPrograms() {
    const hidden: THREE.Object3D[] = []
    this.scene.traverse(o => {
      if (!o.visible) { o.visible = true; hidden.push(o) }
    })
    try {
      this.renderer.compile(this.scene, this.camera)
      // compile() misses shadow-depth and other render-time variants; one
      // offscreen frame forces them without touching the visible canvas.
      const rt = new THREE.WebGLRenderTarget(64, 64)
      this.renderer.setRenderTarget(rt)
      // Some drivers defer specialization until the first real draw. Match
      // the attribute layouts used by flat formation sheets and lit debris.
      const proxies=new THREE.Group()
      const lit=new THREE.PlaneGeometry()
      const flat=lit.clone().deleteAttribute('normal')
      for (const material of [...this.formation.warmupMaterials,this.lava.mudMaterial]) proxies.add(new THREE.Mesh(flat,material))
      for (const material of [this.lava.flowMaterial,this.fragments.warmupMaterial])
        proxies.add(new THREE.Mesh(lit,material))
      for (const mesh of proxies.children) mesh.frustumCulled=false
      this.scene.add(proxies)
      try {
        this.renderer.render(this.scene, this.camera)
      } finally {
        this.scene.remove(proxies)
        this.renderer.setRenderTarget(null)
        flat.dispose()
        lit.dispose()
        rt.dispose()
      }
    } finally {
      for (const o of hidden) o.visible = false
    }
  }

  start() {
    if (this.started) return
    this.started = true
    this.frameCamera(true)
    this.controls.autoRotate = true
    this.skyRig.sun.target.position.set(0, this.baseY + 500, 0)
  }

  private cancelTween = () => {
    this.tween = null
  }

  private beginLook = (e: PointerEvent) => {
    if (!this.roam || e.button !== 0 || !e.isPrimary) return
    e.stopImmediatePropagation()
    this.canvas.setPointerCapture(e.pointerId)
    this.lookDrag = { id:e.pointerId, x:e.clientX, y:e.clientY }
  }

  private endLook = () => { this.lookDrag = null }

  private dragLook = (e: PointerEvent) => {
    const drag = this.lookDrag
    if (!this.roam || !drag || drag.id !== e.pointerId) return
    const radians = this.camera.fov * DEG / Math.max(1,this.canvas.clientHeight)
    const rotation = new THREE.Euler().setFromQuaternion(this.camera.quaternion,'YXZ')
    rotation.y -= (e.clientX-drag.x)*radians
    rotation.x = clamp(rotation.x-(e.clientY-drag.y)*radians,-1.566,1.566)
    drag.x=e.clientX
    drag.y=e.clientY
    const range=this.controls.target.distanceTo(this.camera.position)
    this.camera.quaternion.setFromEuler(rotation)
    this.camera.getWorldDirection(this.controls.target).multiplyScalar(range).add(this.camera.position)
  }

  private get trackingVent() {
    return this.dive && !this.roam && this.env.id==='ocean' &&
      (this.type.id==='submarine' || this.type.id==='fissure')
  }

  private get oceanRift() {
    return this.type?.id==='fissure' && this.env.id==='ocean'
  }

  private get columbia() { return this.env?.id==='columbia' }
  private get formDuration(){return this.columbia ? FORMATION_SECONDS*1.5 : FORMATION_SECONDS}
  private regionalVents:THREE.Vector3[]=[]
  private regionalGround=(x:number,z:number)=>this.terrain.renderedHeight(x,z)

  setDive(on:boolean) {
    if (on===this.dive) return
    this.dive=on
    this.frameCamera()
  }

  private buildWorld(intro = false) {
    this.terrain.build(this.env, this.type, this.params)
    this.landscape.build(this.env, this.type, this.params)
    this.forest.configure(this.env, this.type, this.params)
    this.water.setEnvironment(this.env)
    this.skyRig.setEnvironment(this.env, this.scene)
    this.skyRig.setHour(this.hour)
    this.scene.fog = new THREE.FogExp2(this.env.fogColor, this.env.fogDensity)
    this.ventY = this.terrain.analytic(0, 0)
    this.baseY = this.terrain.analyticBase(0, 0)
    this.lava.reset()
    this.ash.update(0, 0, this.windDir, 0, this.ventY)
    this.pyro.stop()
    this.fountains.stop()
    this.jet.stop()
    this.debris.stop()
    this.lightning.stop()
    this.ashLevel = 0
    this.lavaHeat = 0
    this.terrain.setAsh(0)
    this.terrain.setHeat(0)
    this.terrain.setProgress(0)
    this.formed = false
    this.phase = 'idle'
    this.frameCamera(intro)
  }

  /** Pull back just enough to hold the whole ash column in shot. */
  /**
   * Places the camera on a target-centred orbit, lifting it until the line of
   * sight clears any background ridge. Without this, small edifices in rough
   * terrain get framed from inside a mountain.
   */
  private placeCamera(target: THREE.Vector3, dist: number, elevDeg: number, azRad: number) {
    let elev = elevDeg * DEG
    let best = new THREE.Vector3()
    const summit = new THREE.Vector3(0, this.baseY + this.type.profile.height * 0.96, 0)
    for (let i = 0; i < 8; i++) {
      const pos = new THREE.Vector3(
        Math.cos(elev) * Math.cos(azRad) * dist,
        Math.sin(elev) * dist,
        Math.cos(elev) * Math.sin(azRad) * dist,
      ).add(target)
      const ground = this.terrain.analytic(pos.x, pos.z)
      const clearance = Math.max(160, dist * 0.045)
      if (pos.y < ground + clearance) pos.y = ground + clearance
      best.copy(pos)
      // What has to be visible is the summit, not the target point. A low
      // camera is allowed to lose the toe of the cone behind a foreground
      // ridge; climbing until the whole flank is in view turns every shot
      // into a satellite map.
      if (this.sightClear(pos, summit)) return pos
      elev += 1.6 * DEG
    }
    return best
  }

  /**
   * True when nothing near the edifice crosses the eyeline. Distant ranges
   * are allowed to sit behind the cone: forcing the camera over every ridge
   * in the scene would turn every framing into a satellite view.
   */
  private sightClear(pos: THREE.Vector3, target: THREE.Vector3) {
    const rv = this.type.profile.radius
    const near = Math.max(rv * 2.3, 3000)
    for (let i = 2; i <= 14; i++) {
      const t = i / 15
      const x = pos.x + (target.x - pos.x) * t
      const z = pos.z + (target.z - pos.z) * t
      const y = pos.y + (target.y - pos.y) * t
      const r = Math.hypot(x, z)
      if (r < rv * 1.02 || r > near) continue
      if (this.terrain.analytic(x, z) > y + 24) return false
    }
    return true
  }

  private frameEruption() {
    const col = Math.min(this.derived.columnKm, 13) * 1000
    // Allow plume-oriented shots to look upward; the breached stratovolcano
    // instead keeps an elevated view into the crater.
    if (!this.roam) this.controls.maxPolarAngle = 1.9
    // A roaming operator has the camera; do not yank it away from them.
    if (this.roam) return
    if (this.trackingVent && this.ventY < this.env.seaLevel-20) return
    // Prefer the open face of St. Helens. Other types keep the across-wind
    // bearing so the umbrella is seen face-on.
    const windAz = Math.atan2(this.windDir.y, this.windDir.x)
    const strato = this.type.id === 'strato'
    const caldera = this.type.id === 'caldera'
    const fissure = this.type.id === 'fissure'
    const baseAz = strato || caldera || fissure ? this.type.camera.azimuth * DEG : windAz - Math.PI * 0.34
    // Stay close enough that the edifice is the subject, not a postage stamp.
    // Distance is anchored to the mountain, not the column: a 40 km Plinian
    // plume must run out of the top of the frame, not push the camera into
    // orbit. The column still contributes, but at a fraction of its height.
    const dist = clamp(
      Math.max(
        this.type.camera.distance * (caldera ? 0.92 : strato ? 0.9 : 1),
        col * (strato ? 0.40 : 0.55) + 600,
        (caldera ? this.type.profile.crater * 2.5 : this.type.profile.radius * (fissure ? .8 : 1.2)) + 400,
      ),
      2400,
      11500,
    )

    // A low stand-off puts the edifice in the strip just above the console
    // deck. In mountain sites that spot can be inside a ridge, so probe a few
    // azimuths either side of the chosen bearing and take the one with the
    // most sky under the camera, with a penalty that keeps the shot roughly
    // across the wind.
    let az = baseAz
    // See the vent and spillway from above the breached side, rather than
    // sacrificing the entire mountain to a low-angle plume-only shot.
    const summitClearance = fissure ? dist*.48 : caldera ? dist * 0.65
      : strato ? Math.max(1100, dist * 0.36) : Math.min(col * 0.08, 1600)
    let camY = this.ventY + summitClearance
    let bestScore = Infinity
    for (const off of [0, 0.12, -0.12, 0.24, -0.24, 0.36, -0.36, 0.5, -0.5]) {
      const a = baseAz + off
      const g = this.terrain.analytic(Math.cos(a) * dist, Math.sin(a) * dist)
      const score = g + Math.abs(off) * 220
      if (score < bestScore) {
        bestScore = score
        az = a
        camY = Math.max(this.ventY + summitClearance, g + 700)
      }
    }

    // Put the vent just above the console deck and let the column rise
    // through the open centre of the window. Derived from the projection so
    // it holds at any aspect ratio.
    const halfFov = Math.tan((this.camera.fov * DEG) / 2)
    // Leave the crater and near flank visible above the console, including
    // after the summit drops in an explosive opening.
    const ventNdc = this.type.id === 'maar' ? -0.12
      : this.type.id === 'caldera' ? -0.04
        : this.type.id === 'fissure' || this.type.id === 'cinder' ? 0.08
          : this.type.id === 'dome' ? 0.12 : 0.24
    const ventAngle = Math.atan2(this.ventY - camY, dist)
    const pitch = ventAngle - Math.atan(ventNdc * halfFov)
    const targetY = camY + dist * Math.tan(pitch)
    const target = new THREE.Vector3(0, targetY, 0)
    if(this.columbia)target.z=1650
    const pos = new THREE.Vector3(Math.cos(az) * dist, camY, Math.sin(az) * dist)
    if (import.meta.env.DEV && location.search.includes('dbg')) {
      console.log(
        'FRAME ' +
          JSON.stringify({
            type: this.type.id,
            col,
            dist,
            ventY: this.ventY,
            pos: pos.toArray(),
            target: target.toArray(),
            fov: this.camera.fov,
            scale: this.pointScale,
          }),
      )
    }
    this.tween = {
      p0: this.camera.position.clone(),
      p1: pos,
      t0: this.controls.target.clone(),
      t1: target,
      t: 0,
      dur: 2.2,
    }
  }

  private frameCamera(intro = false) {
    if (this.roam && !intro) return
    const t = this.type
    this.controls.minDistance=this.trackingVent ? 16 : 500
    if (!this.roam) this.controls.maxPolarAngle = 1.525
    const targetY = this.baseY + t.profile.height * (t.id==='fissure' ? .08 : .46)
    const target = new THREE.Vector3(0, targetY, 0)
    // The console covers roughly the outer 40% of the canvas, so the subject
    // has to be framed inside the open centre of the window, not the full
    // render aspect. Real sites get a higher, wider establishing shot: the
    // surrounding ranges are the point, and a valley floor seen from 10°
    // is just a wall of foreground.
    const real = demSpan(this.env.id) > 0
    const d = this.columbia ? 39700 : t.id==='fissure' ? t.camera.distance*.73 : this.env.id === 'rift'
      ? Math.max(12000, t.camera.distance * 1.5)
      : t.id === 'strato' ? t.camera.distance * 1.28
      : t.camera.distance * (real ? 1.5 : 1.32)
    // View the real Hawaiian coast toward the sea, and look along the
    // north-south axis of the Kenya Rift rather than across a near ridge.
    const az = (t.id==='fissure' ? (this.env.id==='fault' ? 68 : 114) : this.env.id === 'coast' ? 225 : this.env.id === 'rift' ? 90 : t.camera.azimuth) * DEG
    const pos = this.columbia ? this.placeCamera(target,d,67,Math.PI/2)
      : this.placeCamera(target, d, t.camera.elevation + (real ? 7 : 0), az)
    if (this.trackingVent) {
      const source=t.id==='fissure' ? fieldAt(this.env.id).feeds[0] : {x:0,z:0}
      target.set(source.x,this.terrain.renderedHeight(source.x,source.z)+8,source.z)
      if (t.id==='submarine') target.y+=68*smoothstep(.012,.094,this.terrain.progressValue)
      if (target.y<0) {
        pos.copy(target).add(this.oceanRift ? new THREE.Vector3(155,238,170) : new THREE.Vector3(330,300,300))
        pos.y=Math.max(pos.y,this.terrain.renderedHeight(pos.x,pos.z)+35)
      }
    } else if (this.env.water && target.y<0) {
      target.y=this.env.seaLevel
      pos.y=Math.max(pos.y,650)
      if (this.env.id==='ocean' && (t.id==='submarine'||t.id==='fissure')) pos.set(640,1120,760)
    }

    const fromPos = intro
      ? new THREE.Vector3(pos.x * 1.55, pos.y + 3200, pos.z * 1.55)
      : this.camera.position.clone()
    const fromTarget = intro ? new THREE.Vector3(0, targetY * 0.4, 0) : this.controls.target.clone()
    const sea=this.env.seaLevel
    const oceanView=this.env.id==='ocean' && (t.id==='submarine'||this.oceanRift)
    const crosses=oceanView && (fromPos.y-sea)*(pos.y-sea)<0

    this.tween = {
      p0: fromPos,
      p1: pos,
      t0: fromTarget,
      t1: target,
      t: 0,
      dur: intro ? 6.5 : crosses ? 3.2 : 2.1,
      crossing: crosses ? (sea-fromPos.y)/(pos.y-fromPos.y) : undefined,
      startDistance: oceanView && !this.trackingVent ? Math.min(500,fromPos.distanceTo(fromTarget)) : undefined,
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.tween = null
      this.camera.position.copy(pos)
      this.controls.target.copy(target)
    }
  }

  private pendingSite?: () => void
  private siteUpload?: ReturnType<typeof stageGeometry>
  private nextShore?: Float32Array

  queueSite(apply?: () => void,site?:SiteResult) {
    this.siteUpload?.return()
    this.siteUpload=undefined
    this.water?.stageMask(this.renderer)
    this.nextShore=site?.mask?.field
    if (site) {
      const packets=[site.terrain.geometry]
      if (site.terrain.walls) packets.push(site.terrain.walls.geometry)
      if (site.terrain.lake) packets.push(site.terrain.lake)
      for (const mesh of site.landscape) if (mesh.coast) packets.push(mesh.geometry)
      this.siteUpload=stageGeometry(this.renderer,packets)
    }
    this.pendingSite=apply
    window.clearTimeout(this.surfaceTimer)
  }

  // Capture immediately after drawing: the WebGL back buffer is discarded
  // on presentation. Fade just the landscape, leaving all controls live.
  private swapSite() {
    if (this.nextShore) {
      this.water.stageMask(this.renderer,this.nextShore)
      this.nextShore=undefined
      return
    }
    if (this.siteUpload && !this.siteUpload.next().done) return
    this.siteUpload=undefined
    const apply=this.pendingSite!
    this.pendingSite=undefined
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return apply()
    const last=document.createElement('canvas')
    last.width=this.canvas.width
    last.height=this.canvas.height
    last.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none'
    last.getContext('2d')?.drawImage(this.canvas,0,0)
    this.canvas.after(last)
    try {
      apply()
    } finally {
      requestAnimationFrame(()=>{
        const fade=last.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(1.035)'}],
          {duration:650,easing:'ease-in-out'})
        fade.onfinish=fade.oncancel=()=>last.remove()
      })
    }
  }

  setScene(kind: VolcanoKind, env: EnvironmentDef, params: Params, site?:SiteResult) {
    if (site) installDemDetail(env.id,env.seaLevel,site.detail)
    this.env = env
    this.scene.fog = new THREE.FogExp2(env.fogColor, env.fogDensity)
    this.water.setEnvironment(env, false)
    this.skyRig.setEnvironment(env, this.scene)
    this.applyCloudCoverage(env)
    this.setVolcano(kind, params, site)
    this.reset(true)
    this.shadowTerrainVersion=-1
    if (site && this.tween && !this.roam) {
      // Do not fly through a new mountain from the previous site's camera.
      this.camera.position.copy(this.tween.p1)
      this.controls.target.copy(this.tween.t1)
      this.tween=null
    }
  }

  setVolcano(kind: VolcanoKind, params: Params, site?:SiteResult) {
    this.type = TYPE_BY_ID[kind]
    this.params = params
    this.snowLine = params.snowLine
    window.clearTimeout(this.surfaceTimer)
    this.derived = computeDerived(this.type, this.params, this.env)
    this.formed = false
    this.phase = 'idle'
    this.terrain.build(this.env, this.type, this.params,site?.terrain)
    this.landscape.build(this.env, this.type, this.params,site?.landscape)
    this.forest.configure(this.env, this.type, this.params,site?.stands)
    if (this.env.water) this.water.buildMask(this.env,site?.mask)
    this.ventY = this.terrain.analytic(0, 0)
    this.baseY = this.terrain.analyticBase(0, 0)
    this.lava.reset()
    this.resetFX()
    this.frameCamera(false)
  }

  setEnvironment(env: EnvironmentDef) {
    this.env = env
    this.scene.fog = new THREE.FogExp2(env.fogColor, env.fogDensity)
    this.terrain.build(env, this.type, this.params)
    this.landscape.build(env, this.type, this.params)
    this.forest.configure(env, this.type, this.params)
    this.water.setEnvironment(env)
    this.skyRig.setEnvironment(env, this.scene)
    this.applyCloudCoverage(env)
    this.ventY = this.terrain.analytic(0, 0)
    this.baseY = this.terrain.analyticBase(0, 0)
    this.lava.reset()
    this.resetFX()
    this.formed = false
    this.phase = 'idle'
    this.terrain.setProgress(0)
    this.forest.setProgress(0)
    this.frameCamera(false)
  }

  updateParams(params: Params) {
    this.params = params
    this.forest.setParams(params)
    this.derived = computeDerived(this.type, this.params, this.env)
    this.ventY = this.terrain.analytic(0, 0)
    if (params.snowLine !== this.snowLine) {
      this.snowLine = params.snowLine
      window.clearTimeout(this.surfaceTimer)
      this.surfaceTimer = window.setTimeout(() => {
        if (!this.disposed) this.terrain.updateSurface(this.params)
      }, 250)
    }
  }

  private applyCloudCoverage(env: EnvironmentDef) {
    // Coverage is a density threshold: higher means clearer sky.
    const cov = env.id === 'rift' ? .56 : env.hdri === 'overcast' ? 0.26 : env.hdri === 'sunset' ? 0.34 : 0.40
    const weather = this.weather?.kind ?? 'clear'
    this.clouds.setCoverage(weather === 'clear' ? cov : WEATHER[weather].cover)
    this.clouds.setWeather(weather, env.platform)
  }

  setHour(hour: number) {
    this.hour = solarLighting(hour).hour
    this.skyRig.setHour(this.hour)
  }

  setAtmosphere(weather: WeatherKind, density: number, color: string) {
    this.post?.rainGlass.setWeather(weather)
    this.weather.setWeather(weather)
    this.skyRig.setWeather(weather)
    this.clouds.setWeather(weather, this.env.platform)
    this.atmosphereDensity = clamp(density, 0, 3)
    this.atmosphereTint = new THREE.Color(color)
    this.skyRig.setAtmosphereTint(this.atmosphereTint)
    if (weather === 'clear') this.applyCloudCoverage(this.env)
    else this.clouds.setCoverage(WEATHER[weather].cover)
  }

  setShowChamber(on: boolean) {
    this.showChamber = on
    if (!on) this.interior.hide()
  }

  setAutoOrbit(on: boolean) {
    this.autoOrbit = on
    if (!this.roam) this.controls.autoRotate = on && this.phase !== 'erupting'
  }

  setGlassPanels(panels: GlassPanel[]) {
    this.post.rainGlass.setPanels(panels)
  }

  /**
   * Free-roam camera: unlock the orbit limits and let WASD/QE fly the camera
   * (wheel still zooms). The auto camera keeps its hands off while it is on.
   */
  setRoam(on: boolean) {
    const wasRoaming=this.roam
    this.roam = on
    this.lookDrag=null
    if (on) {
      this.tween = null
      this.controls.autoRotate = false
      // Flush any residual orbit drag without transferring its momentum
      // into the first-person view.
      const eye=this.camera.position.clone(), target=this.controls.target.clone()
      this.controls.enableDamping=false
      this.controls.update()
      this.camera.position.copy(eye)
      this.controls.target.copy(target)
      this.camera.lookAt(target)
      this.controls.enableDamping=true
      this.controls.minDistance = 1
      this.controls.maxDistance = 120000
      this.controls.minPolarAngle = 0.001
      this.controls.maxPolarAngle = Math.PI - 0.001
    } else {
      this.keys.clear()
      this.controls.minDistance = this.trackingVent ? 16 : 500
      this.controls.maxDistance = 42000
      this.controls.minPolarAngle = 0
      this.controls.maxPolarAngle = this.phase === 'erupting' ? 1.9 : 1.525
      this.controls.autoRotate = this.autoOrbit && this.phase !== 'erupting'
      if (wasRoaming && this.trackingVent) this.frameCamera()
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.roam || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement || (e.target instanceof HTMLElement && e.target.isContentEditable)) return
    const k = e.key.toLowerCase()
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'q' || k === 'e') {
      this.keys.add(k)
      e.preventDefault()
    } else if (k === 'shift') this.keys.add('shift')
  }

  private onKeyUp = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase()
    this.keys.delete(k)
    if (k === 'shift') this.keys.delete('shift')
  }

  private onBlur = () => { this.keys.clear(); this.lookDrag=null }

  private moveRoam(dt: number) {
    const k = this.keys
    if (!k.size) return
    const fwd = new THREE.Vector3()
    this.camera.getWorldDirection(fwd)
    fwd.y = 0
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1)
    fwd.normalize()
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize()
    const move = new THREE.Vector3()
    if (k.has('w')) move.add(fwd)
    if (k.has('s')) move.sub(fwd)
    if (k.has('d')) move.add(right)
    if (k.has('a')) move.sub(right)
    if (k.has('e')) move.y += 1
    if (k.has('q')) move.y -= 1
    if (move.lengthSq() < 1e-6) return
    const dist = this.camera.position.distanceTo(this.controls.target)
    const altitude = Math.max(1, this.camera.position.y - this.terrain.renderedHeight(this.camera.position.x, this.camera.position.z))
    const speed = Math.max(2, Math.min(dist, altitude * 1.5)) * (k.has('shift') ? 2.2 : 0.8) * dt
    move.normalize().multiplyScalar(speed)
    this.camera.position.add(move)
    this.controls.target.add(move)
    this.tween = null
  }

  setQuality(q: Quality) {
    this.quality = q
    this.applyQuality()
  }

  setAdaptiveResolution(enabled: boolean) {
    this.adaptiveEnabled = enabled
    this.adaptiveResolution.reset()
    this.applyResolution()
  }

  private applyResolution() {
    this.renderer.setPixelRatio(this.qualityPixelRatio * this.adaptiveResolution.scale)
    this.post.setPixelRatio(this.renderer.getPixelRatio())
    this.resize()
    this.callbacks.onResolutionScale(this.adaptiveResolution.scale)
  }

  private applyQuality() {
    const dpr = window.devicePixelRatio || 1
    let ratio = 2
    let shadow = 2048
    if (this.quality === 'high') {
      ratio = 1.5
      shadow = 2048
    } else if (this.quality === 'balanced') {
      ratio = 1.15
      shadow = 1024
    }
    this.qualityPixelRatio = Math.min(dpr, ratio)
    this.post.setQuality(this.quality)
    this.plume.setQuality(this.quality)
    if (this.skyRig) {
      this.skyRig.sun.shadow.mapSize.set(shadow, shadow)
      if (this.skyRig.sun.shadow.map) {
        this.skyRig.sun.shadow.map.dispose()
        this.skyRig.sun.shadow.map = null
      }
      this.renderer.shadowMap.needsUpdate = true
    }
    this.applyResolution()
  }

  private finishWorker?:Worker
  private finishUpload?:Generator<void,void>

  private cancelLandscape() {
    this.finishWorker?.terminate()
    this.finishWorker=undefined
    this.finishUpload?.return()
    this.finishUpload=undefined
  }

  // The last construction keyframe is deterministic: deposits have settled
  // out by then. Survey its streams, coastal faces and depth mask in advance.
  private prepareLandscape() {
    if (!this.env.water && this.type.id!=='fissure') return
    const id=this.env.id
    const fallback=()=>{
      this.cancelLandscape()
      this.finishUpload=this.recoverLandscape()
    }
    try {
      const worker=new Worker(new URL('./site.worker.ts',import.meta.url),{type:'module'})
      this.finishWorker=worker
      worker.onmessage=({data}:MessageEvent<FinishedLandscape>)=>{
        if (worker!==this.finishWorker) return
        this.cancelLandscape()
        this.finishUpload=this.installLandscape(data)
      }
      worker.onerror=worker.onmessageerror=()=>{
        if (worker===this.finishWorker) fallback()
      }
      worker.postMessage({id,kind:this.type.id,params:{...this.params},finished:true,
        dem:demTile(id),cover:getLandCoverTile(id),crater:currentCraterSurvey()} satisfies SiteRequest)
    } catch {
      fallback()
    }
  }

  private *recoverLandscape() {
    while (!this.formed) yield
    this.landscape.build(this.env,this.type,this.params)
    if (this.env.water) this.water.buildMask(this.env)
  }

  private *installLandscape(data:FinishedLandscape) {
    yield* stageGeometry(this.renderer,data.landscape.map(m=>m.geometry),()=>this.formed)
    this.landscape.build(this.env,this.type,this.params,data.landscape)
    if (data.mask) this.water.buildMask(this.env,data.mask)
  }

  form() {
    if (this.phase === 'forming') return
    this.phase = 'forming'
    this.formed = false
    this.formT = 0
    this.erupT = 0
    this.intensity = 0
    this.callbacks.onPhase('forming')
    this.callbacks.onProgress(0)
    this.resetFX()
    const fresh=this.terrain.progressValue===0 && !this.terrain.blastDamageValue
    this.terrain.resetDeposits()
    if(!this.columbia) this.landscape.suspendCoast()
    this.gaugeLeverAt = this.time
    this.terrain.setBlastDamage(0)
    this.terrain.resetSnow()
    if (!fresh) {
      this.terrain.setProgress(0)
      if (this.env.water && !this.columbia) this.water.buildMask(this.env)
    }
    this.terrain.setAsh(0)
    this.terrain.setHeat(0)
    this.lava.reset()
    this.frameCamera(false)
    if (!this.roam) this.controls.autoRotate = this.autoOrbit
    if(this.columbia)return
    this.formation.start(this.type, this.env)
    this.prepareLandscape()
  }

  erupt() {
    if (!this.formed) return
    this.gaugeLeverAt = this.time
    this.gaugeBlastAt = -Infinity
    this.gaugeBlastStrength = 0
    this.formation.clear()
    if (this.oceanRift) this.formation.start(this.type,this.env)
    this.interior.hide()
    this.phase = 'erupting'
    // Hold the fireworks until the camera has swung in: the opening blast is
    // the most violent moment of the eruption and must not play off-screen.
    this.erupT = -2.4
    this.blastFired = false
    this.scarStart = this.terrain.blastDamageValue
    this.scarTarget = this.scarStart
    this.scarFinished = true
    this.intensity = 0
    this.derived = computeDerived(this.type, this.params, this.env)
    this.erupDur = this.type.id==='fissure' ? 35+Math.sqrt(this.params.duration)*5 : 28 + this.derived.vei * 2.4
    const damage = this.openingDamage()
    this.calderaCurrentsStarted = false
    this.preparingBlast = this.type.id !== 'caldera' && damage > this.scarStart + 0.01
    // The operator can erupt immediately, before a single armed idle tick.
    if (this.type.id === 'caldera' || this.preparingBlast) this.terrain.prepareBlastField(damage)
    if (this.preparingBlast) this.fragments.prepare(this.terrain, damage)
    if (!this.roam) this.controls.autoRotate = false

    this.ventY = this.terrain.analytic(0, 0)
    this.jet.stop()
    this.debris.stop()
    this.fountains.stop()
    this.pyro.stop()

    if(this.columbia){
      this.frameCamera()
      this.callbacks.onPhase('erupting')
      this.callbacks.onProgress(0)
      return
    }
    this.frameEruption()
    // Prepare the rift channels during the approach. Never reveal a whole
    // length of already elapsed flow on the first frame of a late build.
    if (this.type.id==='fissure' && !this.oceanRift) this.buildLava()
    this.callbacks.onPhase('erupting')
    this.callbacks.onProgress(0)

    // A submarine or coastal blast sends a wave train out across the water.
    if (this.env.water) {
      this.waveT = -1
      this.waveStrength = 0.5 + this.derived.intensity * 0.9
    } else {
      this.waveT = -1
      this.water.setWave(0, 0, -1, 0)
    }
  }

  /**
   * Trigger the opening salvo. Called once the camera is in place, so the
   * shockwave, lateral surge and bomb fall all happen on screen.
   */
  private openingDamage() {
    const fractures = ['strato', 'dome', 'cinder', 'caldera'].includes(this.type.id) &&
      ['Plinian', 'Ultra-Plinian', 'Vulcanian', 'Peléan', 'Strombolian'].includes(this.derived.style)
    return fractures ? clamp(0.2 + this.derived.intensity * 0.38, 0, 1) : this.scarStart
  }

  private openBlast() {
    this.gaugeBlastAt = this.time
    this.gaugeBlastStrength = this.derived.intensity *
      (['Plinian', 'Ultra-Plinian', 'Vulcanian', 'Peléan', 'Strombolian', 'Surtseyan', 'Phreatic'].includes(this.derived.style) ? 1 : 0.12)
    openingBlast({ ...this.soundState(), intensity: this.derived.intensity })
    if (this.env.water) this.waveT = 0
    const style = this.derived.style
    const damage = this.openingDamage()
    if (damage > this.scarStart + 0.01) {
      // A silicic caldera roof subsides; it is not a carpet of upward-ejected
      // terrain wedges. Preserve excavation ejecta for the other archetypes.
      if (this.type.id !== 'caldera') this.fragments.start(this.terrain, damage)
      this.scarTarget = damage
      this.scarFinished = false
    }
    if (this.scarFinished && this.type.id!=='fissure') this.buildLava()
    const explosive =
      style === 'Plinian' ||
      style === 'Ultra-Plinian' ||
      style === 'Vulcanian' ||
      style === 'Peléan' ||
      style === 'Strombolian'

    const vents = this.eruptionVents()

    // Every style gets a molten fountain in the vent; the size and violence
    // are what differ. Hawaiian basalt roars hundreds of metres into the air,
    // a Plinian jet is a smaller incandescent core under a huge ash column.
    let rate = 320
    let power = 90
    let spread = 0.45
    if (style === 'Hawaiian') {
      rate = 1550
      power = 235
      spread = 0.58
    } else if (style === 'Strombolian') {
      rate = 720
      power = 175
      spread = 0.72
    } else if (style === 'Vulcanian') {
      rate = 430
      power = 135
      spread = 0.5
    } else if (style === 'Plinian' || style === 'Ultra-Plinian') {
      rate = 300
      power = 100
      spread = 0.34
    } else if (style === 'Peléan') {
      rate = 260
      power = 82
      spread = 0.3
    } else if (style === 'Surtseyan' || style === 'Phreatic') {
      rate = 230
      power = 74
      spread = 0.5
    }
    if (this.type.id === 'fissure') {
      rate *= 1.7
      power = 45
      spread = .32
    }
    if (this.type.id === 'cinder') {
      rate *= 0.22
      power *= 0.72
    }
    // Within each eruption style, discharge and chamber pressure still matter.
    rate *= clamp(0.55 + Math.sqrt(this.derived.lavaRate) * 0.13, 0.55, 1.8)
    power *= clamp(0.7 + this.params.pressure / 350, 0.75, 1.4)
    // Keep an incandescent core visible beneath the ash without turning the
    // fountain into a second column or changing its ballistic character.
    if (style !== 'Phreatic' && style !== 'Surtseyan') {
      rate *= 1.20
      power *= 1.22
    }
    if (this.type.id !== 'caldera' && !this.oceanRift && vents.length) this.jet.start(vents, this.derived.intensity, rate, power, spread,this.type.id==='fissure')
    else this.jet.stop()
    if ((style === 'Hawaiian' || style === 'Strombolian') && !['cinder','caldera','fissure'].includes(this.type.id)) {
      this.fountains.start(vents[0], this.derived.intensity)
    }

    if (explosive) {
      if (style !== 'Strombolian') this.blastCloud.start(this.ventY, this.derived.intensity)
      this.shockwave.trigger(new THREE.Vector3(0, this.ventY + 40, 0))
      const count =
        style === 'Ultra-Plinian'
          ? 190
          : style === 'Plinian'
            ? 150
            : style === 'Vulcanian'
              ? 80
              : style === 'Peléan'
                ? 60
                : 40
      this.debris.start(this.ventY, this.derived.intensity, count, this.terrain)
    }
    if (this.type.id !== 'caldera' && (
      style === 'Plinian' ||
      style === 'Ultra-Plinian' ||
      style === 'Vulcanian' ||
      style === 'Peléan' ||
      style === 'Surtseyan'
    )) {
      this.pyro.start(this.ventY, this.derived.intensity)
    }
    if (
      (style === 'Plinian' || style === 'Ultra-Plinian') &&
      this.params.humidity > 45
    ) {
      this.lightning.start(this.ventY, this.derived.columnKm * 1000)
    }
  }

  private buildLava() {
    if (this.type.id === 'caldera') {
      // This archetype depicts an ash-rich silicic episode. Post-collapse
      // lava domes/lakes belong to a later geological interval.
      this.lava.reset()
      return
    }
    this.lava.beginBuild(this.terrain, this.type, this.env, this.params, this.derived,
      Math.atan2(this.camera.position.z, this.camera.position.x),this.erupDur*.62)
    this.jet.setVents(this.eruptionVents())
  }

  /** Vents for this edifice: one summit crater, a fissure line, or a ring. */
  private eruptionVents(forming = false) {
    const vents: THREE.Vector3[] = []
    const t = this.type
    const height = (x: number, z: number) =>
      forming ? this.terrain.analyticProgress(x, z) : this.terrain.analytic(x, z)
    if (t.id === 'fissure') {
      const p=forming ? this.terrain.progressValue : this.riftTime()
      for (const {x,z} of activeFissures(p,this.env.id)) {
        if (landCoverAt(this.env.id, x, z) === 80) continue
        vents.push(new THREE.Vector3(x, this.terrain.renderedHeight(x,z)+2,z))
      }
    } else if (t.id === 'caldera') {
      const ring = forming ? this.terrain.progressValue>=.59 && this.terrain.progressValue<.86
        : this.phase==='erupting' && calderaEruption(this.erupT/this.erupDur).ringVents>.05
      for (const {x,z} of calderaVentSites(t.profile.crater,ring))
        vents.push(new THREE.Vector3(x,this.terrain.renderedHeight(x,z)+18,z))
    } else {
      const surface = forming ? height(0, 0) : Math.max(height(0, 0), this.lava.surfaceHeight)
      vents.push(new THREE.Vector3(0, surface, 0))
      const spread = Math.min(180, Math.max(20, t.profile.crater * 0.25))
      for (let i = 0; i < 3; i++) {
        const angle = i * Math.PI * 2 / 3
        const x = Math.cos(angle) * spread
        const z = Math.sin(angle) * spread
        vents.push(new THREE.Vector3(x, Math.max(height(x, z), surface), z))
      }
    }
    return vents
  }

  reset(freshScene = false) {
    this.resetFX()
    this.phase = 'idle'
    this.formed = false
    if (!this.roam) {
      this.controls.maxPolarAngle = 1.525
      this.controls.autoRotate = this.autoOrbit
    }
    this.terrain.resetDeposits()
    if (!freshScene) {
      this.terrain.setBlastDamage(0)
      this.terrain.resetSnow()
      this.terrain.setProgress(0)
    }
    this.forest.setProgress(0)
    if (!freshScene && this.trackingVent) this.frameCamera()
    // Regional deposits move only in the shader, above the fixed ocean mask.
    if (!freshScene && !this.columbia && this.type.id === 'fissure') this.landscape.build(this.env, this.type, this.params)
    if (!freshScene && !this.columbia && this.env.water) {
      this.water.buildMask(this.env)
      this.landscape.rebuildCoast(this.env)
    }
    this.terrain.setAsh(0)
    this.terrain.setHeat(0)
    this.lava.reset()
    this.callbacks.onPhase('idle')
    this.callbacks.onProgress(0)
  }

  private resetFX() {
    this.cancelLandscape()
    this.pillows.mesh.visible=false
    this.pillows.pool.visible=false
    this.water.gas.reset()
    this.riftMelt.mesh.visible=false
    this.chamberReadings.reset()
    this.gaugeLeverAt = -Infinity
    this.gaugeBlastAt = -Infinity
    this.gaugeBlastStrength = 0
    this.formation.clear()
    this.interior.hide()
    this.preparingBlast = false
    resetVolcanoAudio()
    if (!this.roam) this.controls.autoRotate = this.autoOrbit
    this.blastCloud.stop()
    this.fragments.stop()
    this.scarFinished = true
    this.ash.update(0, 0, this.windDir, 0, this.ventY)
    this.pyro.stop()
    this.fountains.stop()
    this.jet.stop()
    this.debris.stop()
    this.lightning.stop()
    this.plume.setIntensity(0)
    this.ashLevel = 0
    this.lavaHeat = 0
    this.intensity = 0
    this.dimCurrent = 0
    this.waveT = -1
    this.water?.setWave(0, 0, -1, 0)
    this.skyRig?.setEruptionDim(0)
    this.terrain.setAsh(0)
    this.terrain.setHeat(0)
  }

  private tick = () => {
    if (this.disposed) return
    this.clock.update()
    const elapsed = this.clock.getDelta()
    const dt = Math.min(elapsed, 0.05)
    if (this.adaptiveEnabled && !document.hidden && this.adaptiveResolution.sample(elapsed) !== null) {
      this.applyResolution()
    }
    this.time += dt
    this.fps += (1 / Math.max(elapsed, 1e-4) - this.fps) * 0.05

    if (this.tween) {
      this.tween.t += dt
      const k = clamp(this.tween.t / this.tween.dur, 0, 1)
      const crossing=this.tween.crossing
      // Ease on both sides of the interface instead of racing through it
      // in the first few frames of a dive or surfacing manoeuvre.
      const e = crossing===undefined ? 1 - Math.pow(1 - k, 3)
        : k<.5 ? crossing*smoothstep(0,.5,k) : crossing+(1-crossing)*smoothstep(.5,1,k)
      this.camera.position.lerpVectors(this.tween.p0, this.tween.p1, e)
      this.controls.target.lerpVectors(this.tween.t0, this.tween.t1, e)
      if(this.tween.startDistance!==undefined)
        this.controls.minDistance=THREE.MathUtils.lerp(this.tween.startDistance,500,e)
      if (k >= 1) this.tween = null
    }

    if (this.roam) this.moveRoam(dt)
    if (this.controls.autoRotate && !this.roam) {
      // OrbitControls advances autoRotate a fixed amount per update. Scale it by
      // frame duration so the formation orbit is not slowed to a crawl on a
      // heavy scene, and give the growth sequence a more readable sweep.
      const speed = this.columbia ? 0 : this.type.id==='fissure' ? .10 : this.phase === 'forming' ? 0.82 : 0.32
      this.controls.autoRotateSpeed = speed * Math.min(2.6, Math.max(0.6, dt * 60))
    } else {
      this.controls.autoRotateSpeed = 0.32
    }
    // Damping decays per update call, so vary frame rate alone would change the
    // feel; convert the base factor into an equivalent per-frame decay for this
    // frame's duration.
    this.controls.dampingFactor =
      1 - Math.pow(1 - 0.055, Math.min(2.6, Math.max(0.6, dt * 60)))
    this.controls.update()

    if (this.phase === 'forming') this.updateForming(dt)
    else if (this.phase === 'erupting') this.updateEruption(dt)
    else if (this.phase === 'aftermath') this.updateAftermath(dt)
    else this.updateIdle(dt)

    const ground = this.terrain.renderedHeight(this.camera.position.x, this.camera.position.z)
    const floor=ground+1.2
    if ((this.roam || this.trackingVent) && this.camera.position.y < floor) {
      const lift = floor - this.camera.position.y
      this.camera.position.y += lift
      this.controls.target.y += lift
    }
    const altitude=this.camera.position.y-this.env.seaLevel
    if(!this.roam && this.env.id==='ocean' && (this.type.id==='submarine'||this.oceanRift) &&
        (this.trackingVent || this.tween?.startDistance!==undefined)){
      // Keep the orbit pivot on the vent, but look up the bubble column
      // as the water surface starts to obscure the crater. This also
      // works in reverse when diving back down from the overview.
      const target=this.controls.target
      const blend=smoothstep(this.oceanRift ? -270 : -135,0,altitude)*smoothstep(0,55,this.env.seaLevel-target.y)
      this.surfaceAim.copy(target)
      const top=this.env.seaLevel+Math.min(0,altitude-8)
      this.surfaceAim.y+=Math.max(0,top-target.y)*blend
      this.camera.lookAt(this.surfaceAim)
    }
    const clearance=Math.min(this.camera.position.y-ground,this.env.water ? Math.abs(altitude) : Infinity)
    const near = .25+14.75*smoothstep(200,320,clearance)
    if (this.camera.near !== near) {
      this.camera.near = near
      this.camera.updateProjectionMatrix()
    }

    if (this.formed) this.terrain.settleSnow(dt)
    if (this.formed) this.fragments.stagePrepared()
    this.updateFX(dt)
    updateVolcanoAudio(this.soundState())
    this.updateSun()
    this.updateShadowMap()
    this.post.setTime(this.time)
    this.render(dt)
    this.updateTelemetry(dt)
    if (this.pendingSite) this.swapSite()
    else if (this.finishUpload?.next().done) this.finishUpload=undefined
  }

  private formHeavyAccum = 0
  private updateForming(dt: number) {
    const previous = this.formT / FORMATION_SECONDS
    this.formT += dt
    const p = clamp(this.formT / this.formDuration, 0, 1)
    if(this.columbia){
      this.terrain.setProgress(p)
      this.callbacks.onProgress(p)
      if(p>=1){
        this.formed=true
        this.phase='armed'
        this.callbacks.onPhase('armed')
      }
      return
    }
    // The edifice grows over the whole sequence: rebuilding the full terrain
    // grid in one frame spikes the 1%/0.1% lows. Slice the vertex work across
    // frames with a small budget instead; forest and chamber stay at 18 Hz.
    // Finish every row at the same elevation. A pending slice may otherwise
    // leave the first rows at an earlier deposit height and redirect overflow.
    this.terrain.setProgress(p, p>=1 && this.type.id==='fissure' ? 0 : 3)
    this.terrain.stepProgress(3)
    // The analytic collision surface describes the finished volcano, so bake
    // it during construction rather than blocking the first armed frame.
    this.terrain.ensureGrid(2)
    this.formHeavyAccum += dt
    const heavy = this.formHeavyAccum >= 1 / 18 || p >= 1
    if (heavy) {
      this.formHeavyAccum = 0
      this.forest.setProgress(p)
      if (this.showChamber) this.interior.update(this.type, this.baseY, this.ventY, p, this.time, formationReservoir(this.type.id, p))
    }
    this.ventY = this.terrain.analyticProgress(0, 0)
    if (this.trackingVent && !this.tween && this.oceanRift) {
      const source=fieldAt(this.env.id).feeds[0]
      const floor=this.terrain.renderedHeight(source.x,source.z)
      this.controls.target.y+=(floor+10-this.controls.target.y)*(1-Math.exp(-dt*2))
    }
    if (this.trackingVent && !this.tween && this.type.id==='submarine') {
      // Track the rising summit. Pull back as it shoals so the camera
      // clears the new island instead of falling inside the cone.
      const summit=this.terrain.renderedHeight(0,0)
      const rise=(summit+8+68*smoothstep(.012,.094,p)-this.controls.target.y)*(1-Math.exp(-dt*5))
      this.controls.target.y+=rise
      this.camera.position.y+=rise
      const range=this.camera.position.distanceTo(this.controls.target)
      const minimum=16+2400*smoothstep(-215,310,summit-this.env.seaLevel)
      if (range<minimum) this.camera.position.sub(this.controls.target).setLength(minimum).add(this.controls.target)
    }
    if (this.type.id==='fissure') {
      this.ruptures(previous,p,false)
    }
    this.formation.update(p, dt, this.time, this.pointScale)
    if (this.type.id==='submarine' && this.env.water)
      this.pillows.update(this.terrain,p,this.time,this.env.seaLevel)
    else {
      this.pillows.mesh.visible=false
      this.pillows.pool.visible=false
      this.pillows.outlets.length=0
    }
    for (const event of FORMATION_EVENTS[this.type.id]) {
      if (previous < event.start && p >= event.start &&
        (event.process === 'steam-blast' || this.type.id === 'caldera' && event.process === 'tephra')) {
        openingBlast({ ...this.soundState(), intensity: .55 }, .45)
        this.shockwave.trigger(new THREE.Vector3(0, this.ventY, 0))
      }
    }
    this.callbacks.onProgress(p)
    if (p >= 1) {
      this.formed = true
      // No more updateForming calls after this: drain any sliced terrain work.
      this.terrain.stepProgress(Number.POSITIVE_INFINITY)
      this.formation.finish()
      this.jet.stop()
      this.phase = 'armed'
      this.callbacks.onPhase('armed')
    }
  }

  private ruptures(before:number,now:number,reopening:boolean) {
    if (now-before>.03) return // Never replay missed events after seeking.
    const cam=this.camera.position, m=this.camera.matrixWorld.elements
    for (const e of fieldAt(this.env.id).events) {
      const at=reopening ? e.reopening : e.time
      if (at<=before || at>now) continue
      const dx=e.x-cam.x, dy=this.terrain.renderedHeight(e.x,e.z)-cam.y, dz=e.z-cam.z
      const distance=Math.max(1,Math.hypot(dx,dy,dz))
      const pan=(dx*m[0]+dy*m[1]+dz*m[2])/distance
      fractureSound(distance,pan,e.strength*(reopening ? .42 : 1))
      if (!reopening) this.formation.fractureDust(e.x,e.z)
    }
  }

  private soundState(): VolcanoSoundState {
    const activity = this.lava.audioActivity
    const p = this.camera.position
    const dx = -p.x, dy = this.ventY - p.y, dz = -p.z
    const distance = Math.max(1, Math.hypot(dx, dy, dz))
    const m = this.camera.matrixWorld.elements
    return {
      kind: this.type.id, style: this.derived.style, phase: this.phase, time: this.time,
      diveDepth:this.env.water ? Math.max(0,this.env.seaLevel-p.y) : 0,
      bubbles:this.water.gas.activity,
      surfaceBubbles:this.water.gas.surfaceActivity,
      progress: this.phase === 'erupting' ? this.erupT / this.erupDur
        : this.phase === 'forming' ? this.formT / this.formDuration : this.phase === 'idle' ? 0 : 1,
      intensity: this.intensity * this.derived.intensity,
      pressure: this.params.pressure, lavaRate: this.derived.lavaRate,
      // During formation the smoke/steam layer follows the visible plumes,
      // not a continuous schedule.
      steam: this.phase === 'forming' ? this.formation.activity : this.derived.steam,
      ash: this.derived.ashFactor,
      lava: this.columbia ? (this.phase==='forming' ? .62*(1-smoothstep(66,72,this.formT)) : this.intensity)
        : this.phase==='forming' && this.type.id==='fissure' ? this.formation.chamberActivity.heat
        : this.phase === 'forming' && this.jet.active ? this.terrain.progressValue * 0.3 : activity.lava,
      lahar: activity.lahar, waterContact: Math.max(activity.steam,this.formation.steamActivity), distance,
      pan: (dx * m[0] + dy * m[1] + dz * m[2]) / distance,
    }
  }

  private updateIdle(dt: number) {
    if (this.formed) {
      this.formation.update(1, dt, this.time, this.pointScale)
      this.plume.setIntensity(0.11)
      this.ashLevel = 0
      this.prewarmBlast()
    } else {
      this.plume.setIntensity(0)
    }
  }

  private updateEruption(dt: number) {
    if(this.columbia){
      this.erupT+=dt
      const t=clamp(this.erupT/this.erupDur,0,1)
      this.intensity=smoothstep(0,.1,t)*(1-smoothstep(.84,1,t))
      this.callbacks.onProgress(t)
      if(t>=1){
        this.phase='aftermath'
        this.callbacks.onPhase('aftermath')
        this.callbacks.onEruptionEnd()
      }
      return
    }
    if (this.lava.prepareStep(6)) this.jet.setVents(this.eruptionVents())
    if (!this.blastFired && this.preparingBlast) this.fragments.prepareStep(3)
    this.erupT += dt
    // On slower machines keep rendering the approach rather than forcing an
    // unfinished preparation through synchronously on the explosion frame.
    if (!this.blastFired && ((this.preparingBlast && !this.fragments.ready) ||
      (this.type?.id==='fissure' && this.lava.preparing))) {
      this.erupT = Math.min(this.erupT, -0.001)
    }
    if (this.erupT >= 0 && !this.blastFired) {
      this.blastFired = true
      this.preparingBlast = false
      this.openBlast()
    }
    if (!this.scarFinished) {
      const progress = this.type?.id === 'caldera'
        ? calderaEruption(this.erupT/this.erupDur).collapse
        : smoothstep(0, 1.4, Math.max(0, this.erupT))
      const done = progress >= 1
      this.terrain.setBlastDamage(this.scarStart + (this.scarTarget - this.scarStart) * progress, done)
      this.ventY = this.terrain.analytic(0, 0)
      this.jet.setVents(this.eruptionVents())
      if (done) {
        this.scarFinished = true
        this.buildLava()
      }
    }
    const t = clamp(this.erupT / this.erupDur, 0, 1)
    if (this.type?.id==='fissure' && this.blastFired) {
      const now=eruptionRiftTime(t)
      if (this.oceanRift) this.formation.update(now,dt,this.time,this.pointScale)
      this.ruptures(eruptionRiftTime((this.erupT-dt)/this.erupDur),now,true)
    }
    if (this.type?.id === 'caldera' && this.blastFired && !this.calderaCurrentsStarted &&
      calderaEruption(t).currents>.1) {
      this.calderaCurrentsStarted=true
      const sources = [.25,1.35,2.7,3.9,5.15].map(angle=>{
        const {x,z}=calderaBoundaryPoint(this.type.profile.crater,angle,1.3)
        return new THREE.Vector3(x,this.terrain.renderedHeight(x,z)+30,z)
      })
      this.pyro.start(this.ventY,this.derived.intensity,sources,1.6)
    }
    const env = smoothstep(0, 0.1, t) * (1 - smoothstep(0.72, 1.0, t))
    this.intensity = env
    this.callbacks.onProgress(t)

    const ash = this.derived.ashFactor
    this.ashLevel = env * ash
    this.lavaHeat = clamp(0.45 + env * 0.7, 0, 1.15)

    this.terrain.setAsh(clamp(0.92 * ash * smoothstep(0.18, 0.55, t), 0, 0.95))
    this.terrain.setHeat(0.35 * env)

    this.lava.setReveal(clamp(this.type?.id==='fissure' ? (t-.035)/.88 : (t - 0.06) / 0.62, 0, 1))
    this.lava.setHeat(this.lavaHeat * (1 - smoothstep(0.82, 1.0, t) * 0.25))

    this.ash.update(
      this.time,
      env * ash * 1.25,
      this.windDir,
      this.params.wind,
      this.ventY,
    )
    if (this.lightning.flashValue !== undefined) {
      this.post.setFlash(this.lightning.flashValue)
    }

    if (t >= 1) {
      this.phase = 'aftermath'
      this.jet.stop()
      this.fountains.stop()
      this.pyro.stop()
      this.lightning.stop()
      if (!this.roam) this.controls.autoRotate = this.autoOrbit
      if (!this.roam) this.frameCamera(false)
      this.callbacks.onPhase('aftermath')
      this.callbacks.onEruptionEnd(this.type.id==='fissure' ? this.lava.longestFlowKm : undefined)
    }
  }

  private updateAftermath(dt: number) {
    if (this.oceanRift) this.formation.update(1,dt,this.time,this.pointScale)
    this.intensity += (0 - this.intensity) * Math.min(1, dt * 1.2)
    this.lavaHeat = Math.max(0.04, this.lavaHeat - dt * 0.022)
    this.lava.setHeat(this.lavaHeat)
    this.ashLevel += (this.derived.ashFactor * 0.28 - this.ashLevel) * dt * 0.15
    this.ash.update(
      this.time,
      this.ashLevel * 0.35,
      this.windDir,
      this.params.wind,
      this.ventY,
    )
    this.terrain.setHeat(0.08)
    this.plume.setIntensity(0.18)
  }

  private plumeSunView = new THREE.Vector3(0.4, 0.7, 0.6)
  private plumeVentKey = ''

  private riftTime() {
    return this.phase==='erupting' ? eruptionRiftTime(clamp(this.erupT/this.erupDur,0,1))
      : this.phase==='forming' ? this.terrain.progressValue : .68
  }

  private updateFX(dt: number) {
    const ventKey = `${this.type.id}:${this.env.id}:${this.formed}`
    if(this.columbia){
      const repeat=this.phase==='erupting'
      const clock=repeat ? clamp(this.erupT/this.erupDur,0,1) : this.phase==='forming' ? this.formT/FORMATION_SECONDS : 1
      this.terrain.setRiftTime(repeat ? clock : this.phase==='aftermath' ? 1 : -1)
      const rate=columbiaVents(this.regionalVents,clock,repeat,this.regionalGround)
      this.riftMelt.updateRegional(this.regionalVents,this.time,rate)
      if(this.regionalVents.length){
        if(!this.jet.active)this.jet.start(this.regionalVents,this.derived.intensity,560,66,.28,true)
        this.jet.setRateMultiplier(rate)
      }else if(this.jet.active)this.jet.stop()
    } else if (ventKey !== this.plumeVentKey || this.type.id === 'caldera' || this.type.id==='fissure') {
      const distributed = this.type.id === 'fissure' || this.type.id === 'caldera'
      let vents=distributed ? this.eruptionVents(!this.formed) : []
      if (this.type.id==='fissure') {
        const erupting=this.phase==='erupting' && this.blastFired
        if (!this.oceanRift && (erupting || this.phase==='forming')) this.riftMelt.update(this.riftTime(),this.time,this.env.id)
        else this.riftMelt.mesh.visible=false
        this.terrain.setRiftTime(erupting ? this.riftTime() : -1)
        if (erupting) {
          this.jet.setVents(vents)
          this.jet.setRateMultiplier(vents.length ? (.28+.72*smoothstep(1,14,vents.length))*
            (1-smoothstep(.75,.98,this.erupT/this.erupDur)) : 0)
        }
        // Keep gas parcels assigned to the same segment as its jets wane.
        vents=fieldAt(this.env.id).gas.map(({x,z})=>{
          return new THREE.Vector3(x,this.terrain.renderedHeight(x,z)+5,z)
        })
      }
      this.plume.setVents(vents, this.ventY + 30,
        this.type.id==='caldera' ? this.type.profile.crater*.65 : 0,
        this.type.id==='fissure' ? this.riftTime() : undefined)
      this.plumeVentKey = ventKey
    }
    this.plumeSunView.copy(this.skyRig.sunDir).transformDirection(this.camera.matrixWorldInverse)
    const d = this.derived
    let height = 500
    let steam = d.steam
    let plumeDark = d.plumeDark
    let pIntensity = this.phase === 'forming' ? 0.1 : this.phase === 'idle' ? 0 : 0.11

    if (this.phase === 'forming') {
      const activity = formationActivity(this.type.id, this.terrain.progressValue)
      const submerged = this.env.water && this.ventY < this.env.seaLevel - 20
      height = 350 + activity.tephra * 4200 + activity.steam * 1200
      pIntensity = submerged ? 0 : activity.tephra * .75 + activity.steam * .55 + activity.lava * .08
      if(this.type.id==='submarine') pIntensity*=.24
      steam = this.type.id === 'maar' || this.type.id === 'submarine' ? 1 : .2
      plumeDark = this.type.id === 'maar' ? .18 : activity.tephra > .05 ? .72 : .1
    } else if (this.phase === 'erupting') {
      const rise = smoothstep(0, 0.4, clamp(this.erupT / this.erupDur, 0, 1))
      height = 400 + Math.min(d.columnKm * 1000, 13000) * rise
      pIntensity = 0.35 + this.intensity * 0.85
      if (this.type.id === 'caldera' && !this.blastFired) {
        height=350
        pIntensity=.04
      }
    } else if (this.phase === 'aftermath') {
      height = 1400
      pIntensity = 0.22
    } else if (this.formed) {
      height = 1700
      steam = 0.85
      plumeDark = 0.1
      pIntensity = 0.14
    }

    if (this.type.id==='fissure' && d.style==='Hawaiian') {
      // Wind-blown volcanic gas, with much less ash than a central column.
      height = this.phase==='erupting' ? Math.min(1150,height) : 480
      steam=.86
      plumeDark=.08
      pIntensity*=this.phase==='erupting' ? .19 : this.phase==='forming' ? .55 : .23
    }
    this.plume.setIntensity(this.oceanRift || this.columbia ? 0 : pIntensity)
    const style = this.derived.style
    const widthScale =
      this.phase === 'erupting'
        ? style === 'Ultra-Plinian'
          ? 1.55
          : style === 'Plinian'
            ? 1.38
            : style === 'Surtseyan'
              ? 1.3
              : style === 'Vulcanian'
                ? 1.18
                : style === 'Hawaiian'
                  ? 0.72
                  : 1
        : 1
    this.plume.update(
      this.time,
      height,
      this.ventY + 30,
      steam,
      plumeDark,
      this.params.wind,
      this.windDir,
      this.skyRig.sun.color,
      this.pointScale,
      this.plumeSunView,
      widthScale,
      this.camera,
      this.phase === 'erupting' && !['fissure', 'caldera'].includes(this.type.id)
        ? this.type.profile.crater * 0.82 : 0,
    )

    this.lava.update(this.time, this.pointScale)
    this.landscape.update(this.time)
    this.blastCloud.update(dt, this.pointScale)
    this.fragments.update(dt)
    this.forest.update(this.camera,this.pointScale)
    const submerged=this.env.water && this.camera.position.y<this.env.seaLevel
    if (this.groundDetail.update(dt, this.camera, this.quality !== 'balanced' && !submerged, 1.3)) {
      this.renderer.shadowMap.needsUpdate = true
    }
    this.ash.update(
      this.time,
      this.ashLevel,
      this.windDir,
      this.params.wind,
      this.ventY,
    )
    this.pyro.update(dt, this.terrain, this.derived.intensity)
    this.fountains.update(dt, this.time)
    this.jet.update(dt, this.time)
    this.debris.update(dt)
    this.lightning.update(dt)
    this.shockwave.update(dt)
    this.skyRig.update(dt, this.camera)
    const solar = solarLighting(this.hour)
    const daylight = solar.daylight
    this.daylightUniform.value = .025 + daylight * .975 + this.weather.flash * .5
    this.lava.setDaylight(this.daylightUniform.value,this.skyRig.sun,this.skyRig.sunDir)
    this.formation.setDaylight(this.daylightUniform.value)
    this.weather.update(dt, this.time, this.camera, this.terrain, daylight, this.windDir, this.pointScale, this.shakeOffset)
    updateWeatherAudio({ kind: this.weather.kind, wind: this.params.wind })
    if (this.weather.strikeId !== this.lastWeatherStrike) {
      this.lastWeatherStrike = this.weather.strikeId
      this.viewSource.copy(this.weather.strikePosition).sub(this.camera.position)
      const distance = this.viewSource.length(), m = this.camera.matrixWorld.elements
      const pan = (this.viewSource.x*m[0]+this.viewSource.y*m[1]+this.viewSource.z*m[2])/Math.max(1,distance)
      weatherThunder({ distance, pan })
    }
    const weatherShade = this.weather.kind === 'storm' ? .55 : this.weather.kind === 'snow' ? .75 : 1
    this.smokeLighting.begin(this.camera, .025 + daylight * .975 * weatherShade,
      Math.max(this.weather.flash, this.lightning.flashValue))
    for (const source of this.formation.heatSources) this.smokeLighting.add(source)
    // Cover the vent and separate flanks instead of spending the budget on
    // several almost coincident samples from one stream.
    for (let i = 0; i < this.lava.heatSources.length; i += 3) this.smokeLighting.add(this.lava.heatSources[i])
    for (const light of this.jet.emissionLights) {
      this.smokeLighting.add({ position: light.position, radius: 350, power: light.intensity / 1e5 }, light.color)
    }
    this.post.setFlash(Math.max(this.lightning.flashValue, this.weather.flash))
    if (this.waveT >= 0) {
      this.waveT += dt
      // Start the wave at the approximate shoreline of an oceanic edifice;
      // otherwise a ring born at the vent remains hidden under a wide island
      // for most of the eruption.
      const startRadius = this.water.waveStartRadius
      const radius = startRadius + this.waveT * 210
      const fade = (1 - smoothstep(34, 66, this.waveT)) * smoothstep(0, 1.6, this.waveT)
      this.water.setWave(0, 0, radius, this.waveStrength * fade)
      if (this.waveT > 64) {
        this.waveT = -1
        this.water.setWave(0, 0, -1, 0)
      }
    }
    const closedVent=this.pillows.pool.visible && this.pillows.pool.position.y>=this.env.seaLevel-1
    this.water.setClosedVent(closedVent)
    this.water.update(this.time, this.skyRig.sunDir, this.skyRig.sun.color, this.camera, this.windDir)
    if(this.env.water && (this.oceanRift || this.type.id==='submarine' || this.type.id==='shield')){
      const active=this.phase==='forming' || (this.phase==='erupting' && this.blastFired)
      const sources=!active ? [] : this.oceanRift ? activeFissures(this.riftTime(),this.env.id)
        .map(v=>{
          const line=fractureLines(v.z,this.env.id).find(l=>l.id===v.focus)!
          return {x:v.x,z:v.z,radius:line.width*.55*line.taper,along:34}
        })
        : this.type.id==='shield' ? (this.phase==='forming' && this.terrain.progressValue>.045 && this.ventY<this.env.seaLevel
          ? [{x:0,z:0,radius:this.type.profile.crater*.65}] : [])
        : this.phase==='forming' && this.terrain.progressValue>.045
          ? closedVent
            ? this.pillows.outlets
            : [{x:0,z:0,radius:61*smoothstep(.012,.094,this.terrain.progressValue)},...this.pillows.outlets] : []
      this.water.gas.update(dt,this.env.seaLevel,this.terrain,sources,this.pointScale,this.camera.position.y-this.env.seaLevel)
    }
    this.clouds.update(this.time, this.camera, this.skyRig.sunDir, this.skyRig.sun.color, this.dimCurrent)
    this.clouds.setLighting(daylight, this.weather.kind === 'storm' ? .75 : 0, this.weather.flash,
      this.skyRig.cloudAmbientColor, solar.twilight)

    const targetDim =
      this.phase === 'erupting'
        ? this.intensity * this.derived.ashFactor * 0.62
        : this.phase === 'aftermath'
          ? 0.12
          : 0
    this.dimCurrent += (targetDim - this.dimCurrent) * Math.min(1, dt * 1.4)
    this.skyRig.setEruptionDim(Math.max(this.dimCurrent, this.weather.kind === 'storm' ? .65 : this.weather.kind === 'snow' ? .35 : 0))

    if (this.scene.fog instanceof THREE.FogExp2) {
      const base = this.env.fogDensity
      this.scene.fog.density = base * (1 + this.dimCurrent * 0.55) * this.atmosphereDensity
      this.scene.fog.color.copy(this.skyRig.horizonColor)
      this.clouds.setHorizon(this.scene.fog.color)
      this.water.setFog(this.scene.fog)
    }

    const au = this.post.atmosphere.uniforms
    au.uDiveDepth.value=this.env.water ? this.env.seaLevel-this.camera.position.y : -1e6
    const hot=this.type.id==='submarine' && this.phase==='forming' ? this.formation.chamberActivity.heat : 0
    au.uSubseaVent.value.set(0,this.ventY+58,0,hot)
    au.uLayer.value = this.env.platform + 700
    au.uWeather.value = this.weather.kind === 'storm' ? 2 : this.weather.kind === 'snow' ? 1 : 0
    au.uCloudBase.value = this.env.platform + (this.weather.kind === 'snow' ? 3400 : 4200)
    au.uDensity.value = (WEATHER[this.weather.kind].density + this.env.fogDensity * .15) * this.atmosphereDensity
    au.uFogColor.value.copy((this.scene.fog as THREE.FogExp2).color)
    this.projectedSource.copy(this.camera.position).addScaledVector(this.skyRig.sunDir, 60000).project(this.camera)
    au.uSun.value.set(this.projectedSource.x * .5 + .5, this.projectedSource.y * .5 + .5,
      this.skyRig.sunDir.dot(this.camera.getWorldDirection(this.viewSource)) > 0 ? 1 : 0)
    if (this.weather.kind === 'storm' || this.weather.kind === 'snow') au.uSun.value.z = 0
    au.uSunColor.value.copy(this.skyRig.sun.color)
    au.uSunDirection.value.copy(this.skyRig.sunDir)
    au.uSunPower.value = this.skyRig.sun.intensity / 3.6
    this.post.bloom.threshold = 1.05 + daylight * .25
    let sourceCount = 0
    for (const sources of [this.lava.heatSources, this.formation.heatSources]) for (const source of sources) {
      if (sourceCount >= 12) break
      if (source.power <= .001) continue
      this.viewSource.copy(source.position).applyMatrix4(this.camera.matrixWorldInverse)
      if (this.viewSource.z >= -1) continue
      this.projectedSource.copy(source.position).project(this.camera)
      const radius = clamp(source.radius / -this.viewSource.z, .003, .2)
      au.uHeat.value[sourceCount].set(this.projectedSource.x * .5 + .5, this.projectedSource.y * .5 + .5, radius, source.power)
      au.uHeatDepth.value[sourceCount] = -this.viewSource.z
      sourceCount++
    }
    au.uHeatCount.value = sourceCount

    const vent = new THREE.Vector3(0, this.ventY + 120, 0).project(this.camera)
    this.ventUV.set(vent.x * 0.5 + 0.5, vent.y * 0.5 + 0.5)
    // Surface-routed, depth-aware shimmer now runs in HDR, before tone mapping.
    this.post.setHeat(0, this.ventUV)
  }

  private render(dt: number) {
    let shake = 0
    if (this.phase === 'erupting') {
      shake = this.intensity * this.derived.intensity * 0.0055 * this.camera.position.distanceTo(this.controls.target)
    }
    // Snowfall reads as camera shake riding the flakes; with snow on, the
    // screen stays steady and the weather carries the motion.
    if (this.weather.kind === 'snow') shake = 0
    if (shake > 0) {
      const ox = (Math.random() - 0.5) * shake
      const oy = (Math.random() - 0.5) * shake
      const oz = (Math.random() - 0.5) * shake
      // Precipitation compensates for this offset so the shake never rides
      // the rain or snow.
      this.shakeOffset.set(ox, oy, oz)
      this.camera.position.x += ox
      this.camera.position.y += oy
      this.camera.position.z += oz
      this.post.render(dt)
      this.camera.position.x -= ox
      this.camera.position.y -= oy
      this.camera.position.z -= oz
    } else {
      this.shakeOffset.set(0, 0, 0)
      this.post.render(dt)
    }
  }

  private updateSun() {
    const ground = this.terrain.renderedHeight(this.camera.position.x, this.camera.position.z)
    this.skyRig.setShadowFocus(this.camera, ground, this.env.platform + 400)
    this.terrain.light.update(this.renderer,this.terrain.mesh,this.skyRig.sunDir,this.time)
  }

  private updateShadowMap() {
    const light = this.skyRig.sun
    const terrainVersion = this.terrain.geometry.getAttribute('position').version
    const forestVersion = this.forest.shadowVersion
    const extent = (light.shadow.camera as THREE.OrthographicCamera).right
    const dynamic = (this.debris.active || this.jet.active || this.phase === 'forming' || (this.columbia && this.phase==='erupting')) &&
      this.time - this.dynamicShadowTime > (this.phase === 'forming' ? 0.25 : 0.1)
    // The seamount streams a new surface every frame. Keep shadow refreshes
    // near the old sliced cadence rather than redrawing the whole site at FPS.
    const streaming=this.phase==='forming'
    if (
      dynamic || (terrainVersion !== this.shadowTerrainVersion && (!streaming || this.time-this.dynamicShadowTime>.10)) ||
      forestVersion !== this.shadowForestVersion ||
      extent !== this.shadowExtent ||
      this.shadowSunPosition.distanceToSquared(light.position) > 0.01 ||
      this.shadowSunTarget.distanceToSquared(light.target.position) > 0.01
    ) {
      this.renderer.shadowMap.needsUpdate = true
      this.dynamicShadowTime = this.time
      this.shadowTerrainVersion = terrainVersion
      this.shadowForestVersion = forestVersion
      this.shadowExtent = extent
      this.shadowSunPosition.copy(light.position)
      this.shadowSunTarget.copy(light.target.position)
    }
  }

  private updateTelemetry(dt: number) {
    const progress = this.phase === 'forming' ? this.formT / this.formDuration
      : this.phase === 'erupting' ? this.erupT / this.erupDur : 1
    const forming = this.phase === 'forming'
    const formation = forming ? this.formation.chamberActivity : { discharge: 0, heat: 0 }
    const event = forming ? formationActivity(this.type.id, progress) : { tephra: 0, steam: 0, collapse: 0 }
    const lava = this.lava.audioActivity
    const readings = this.chamberReadings.step(chamberInstruments(this.params, this.phase, progress, this.lavaHeat, {
      kind: this.type.id,
      discharge: forming ? formation.discharge : Math.max(this.jet.dischargeActivity, lava.lava * 0.65),
      heat: forming ? formation.heat : Math.max(lava.lava * this.lavaHeat, this.jet.active ? 0.8 : 0),
      burst: Math.max(event.tephra, event.steam),
      collapse: event.collapse,
      eruptionSeconds: this.erupT,
      blastAge: this.time - this.gaugeBlastAt,
      blastStrength: this.gaugeBlastStrength,
      leverAge: this.time - this.gaugeLeverAt,
    }), dt, this.phase)
    this.telemetryTimer += dt
    if (this.telemetryTimer < 1 / 12) return
    this.telemetryTimer = 0
    const d = this.derived
    const active = this.phase === 'erupting' ? this.intensity : 0
    this.callbacks.onTelemetry({
      pressure: readings.pressure,
      temperature: readings.temperature,
      plume:
        this.phase === 'erupting'
          ? d.columnKm * (0.45 + 0.55 * smoothstep(0, 0.5, this.erupT / this.erupDur))
          : this.formed
            ? 0.18
            : 0,
      tremor: d.tremor * (0.18 + active * 0.95 + (this.formed ? 0.12 : 0)),
      tilt: d.tilt * (0.5 + active * 0.6),
      fps: Math.round(this.fps),
    })
  }

  private resize() {
    const parent = this.canvas.parentElement
    const w = parent?.clientWidth || window.innerWidth
    const h = parent?.clientHeight || window.innerHeight
    if (w <= 0 || h <= 0) return
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
    this.post?.setSize(w, h)
    const draw = new THREE.Vector2()
    this.renderer.getDrawingBufferSize(draw)
    this.pointScale = draw.y / (2 * Math.tan((this.camera.fov * DEG) / 2))
  }

  /** Camera / plume telemetry for headless QA. */
  debugInfo() {
    const v = new THREE.Vector3(0, this.ventY, 0).project(this.camera)
    const rect = this.renderer.domElement.getBoundingClientRect()
    return {
      phase: this.phase,
      ventY: this.ventY,
      baseY: this.baseY,
      dem: demSpan(this.env.id),
      col: this.derived.columnKm,
      erupDur: this.erupDur,
      erupT: this.erupT,
      cam: this.camera.position.toArray().map((v) => Math.round(v)),
      target: this.controls.target.toArray().map((v) => Math.round(v)),
      screen: {
        w: Math.round(rect.width),
        h: Math.round(rect.height),
        top: Math.round(rect.top),
        vent: [
          Math.round((v.x * 0.5 + 0.5) * rect.width),
          Math.round((-v.y * 0.5 + 0.5) * rect.height),
        ],
      },
      plume: this.plume.debug(),
    }
  }

  /** Renders one frame and returns a downscaled JPEG — used by the dev QA hook. */
  snapshot(width = 1280, height = 800, quality = 0.86) {
    this.post.render(0)
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    const ctx = c.getContext('2d')!
    ctx.drawImage(this.renderer.domElement, 0, 0, width, height)
    return c.toDataURL('image/jpeg', quality)
  }

  dispose() {
    this.cancelLandscape()
    this.queueSite()
    resetVolcanoAudio()
    this.disposed = true
    this.renderer.setAnimationLoop(null)
    this.resizeObserver.disconnect()
    this.canvas.removeEventListener('pointerdown', this.cancelTween)
    this.canvas.removeEventListener('pointerdown', this.beginLook, true)
    this.canvas.removeEventListener('pointermove', this.dragLook)
    this.canvas.removeEventListener('lostpointercapture', this.endLook)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    window.clearTimeout(this.surfaceTimer)
    this.terrain.dispose()
    this.riftMelt.dispose()
    this.landscape.dispose()
    this.forest.dispose()
    this.formation.dispose()
    this.water.dispose()
    this.pillows.dispose()
    this.plume.dispose()
    this.blastCloud.dispose()
    this.fragments.dispose()
    this.interior.dispose()
    this.lava.dispose()
    this.ash.dispose()
    this.pyro.dispose()
    this.fountains.dispose()
    this.jet.dispose()
    this.debris.dispose()
    this.lightning.dispose()
    this.shockwave.dispose()
    this.skyRig.dispose()
    this.clouds.dispose()
    this.weather.dispose()
    this.groundDetail.dispose()
    this.post.dispose()
    this.assets.dispose()
    this.renderer.dispose()
  }
}
