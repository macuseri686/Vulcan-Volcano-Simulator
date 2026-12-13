import * as THREE from 'three'
import type { EnvironmentDef, Params, VolcanoType } from '../sim/data'
import type { Derived } from '../sim/physics'
import { clamp, fbm2, GLSL_NOISE, mulberry32, smoothstep } from '../lib/noise'
import type { AssetLibrary } from './textures'
import type { Terrain } from './terrain'
import { laharDimensions, laharRouteSteps } from '../sim/lahar'
import { hasSummitSnow } from '../sim/terrainMath'
import { fieldAt, fissureRunout, fissureBudget, riftFlowPhase } from '../sim/fissure'
import { findRimOutlets } from '../sim/outlets'
import { planCalderaLakeSteps } from '../sim/calderaLake'
import { calderaPit } from '../sim/calderaPit'
import { ContactSteam, type SteamContact } from './contactSteam'
import { isWaterContact } from '../sim/waterContact'
import { drapeGeometrySteps } from './drape'
import { lavaVertex, lavaFragment, lakeSurfaceGeometry, clipLakeToBedSteps } from './lavaSurface'
import { lavaRadiance } from '../sim/lighting'
import { linkDaylight } from './daylight'
import type { SmokeLighting } from './smokeLighting'

function lavaMaterial(assets: AssetLibrary, ownReveal = false, lake = false) {
  const uniforms: Record<string, THREE.IUniform> = {
    ...THREE.UniformsLib.fog,
    uTime: { value: 0 },
    uHeat: { value: 0 },
    uRadiance: { value: 0 },
    uBasaltField: { value: 0 },
    uWaterline: { value: -1e6 },
    uTemperature: { value: 1140 },
    uDaylight: { value: 1 },
    uReveal: { value: ownReveal ? 1 : 0 },
    uLake: { value: lake ? 1 : 0 },
    tCrust: { value: assets.crust },
    uSeed: { value: Math.random() * 10 },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: lavaVertex,
    fragmentShader: lavaFragment,
    depthTest: true,
    depthWrite: true,
    polygonOffset: false,
    fog: true,
  })
  material.toneMapped = true
  // The lake is a real surface, not a decal. Slope-scaled depth bias becomes
  // enormous at grazing angles and can pull it through the crater walls.
  return { material, uniforms }
}

function laharMaterial(assets: AssetLibrary) {
  const uniforms: Record<string, THREE.IUniform> = {
    ...THREE.UniformsLib.fog,
    uTime: { value: 0 },
    uReveal: { value: 0 },
    tCrust: { value: assets.crust },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec2 aMetric;
      attribute float aPhase;
      varying vec2 vUv;
      varying vec2 vMetric;
      varying float vPhase;
      varying float vViewDist;
      void main() {
        vUv = uv;
        vMetric = aMetric;
        vPhase = aPhase;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewDist = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      #include <fog_pars_fragment>
      varying vec2 vUv;
      varying vec2 vMetric;
      varying float vPhase;
      uniform float uTime;
      uniform float uReveal;
      uniform sampler2D tCrust;
      ${GLSL_NOISE}
      void main() {
        float rev = clamp((uReveal - vPhase) / max(1.0 - vPhase, 0.001), 0.0, 1.0);
        float tip = rev - pow(abs(vUv.x - 0.5) * 2.0, 2.0) * 0.04;
        if (vUv.y > tip) discard;
        float margin = vfbm(vec2(vMetric.y * 0.0025, vPhase * 9.0));
        if (min(vUv.x, 1.0 - vUv.x) < 0.03 + margin * 0.14) discard;
        vec4 c = texture2D(tCrust, vec2(vMetric.x * 0.04, vMetric.y * 0.04 - uTime * 0.09));
        vec4 d = texture2D(tCrust, vec2(vMetric.x * 0.11 + 0.4, vMetric.y * 0.11 - uTime * 0.16));
        // Moving bands and suspended sediment distinguish turbulent mud from
        // a static grey ribbon, with lighter froth at its advancing front.
        float n = vfbm(vec2(vMetric.x * 0.009, vMetric.y * 0.005 - uTime * 0.035));
        float surge = sin(vMetric.y * 0.012 - uTime * 0.65 + n * 7.0 + vMetric.x * 0.012);
        float streak = smoothstep(0.2, 0.8, 0.5 + 0.5 * surge) * (0.35 + n * 0.65);
        vec3 col = mix(vec3(0.052, 0.048, 0.043), vec3(0.20, 0.185, 0.165), smoothstep(0.18, 0.75, n));
        col += vec3(0.16, 0.145, 0.125) * streak;
        float front = smoothstep(tip - 0.035, tip, vUv.y);
        col = mix(col, vec3(0.34, 0.315, 0.28), front * (0.35 + 0.35 * d.r));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
  ;(material as any).polygonOffset = true
  ;(material as any).polygonOffsetFactor = -2
  ;(material as any).polygonOffsetUnits = -2
  return { material, uniforms }
}

export class LavaSystem {
  group = new THREE.Group()
  private ribbons: THREE.Mesh[] = []
  private lahars: THREE.Mesh[] = []
  private laharSpray: THREE.Points[] = []
  private sprayUniforms: Record<string, THREE.IUniform>
  private sprayMaterial: THREE.ShaderMaterial
  private lake: THREE.Mesh | null = null
  private main: ReturnType<typeof lavaMaterial>
  private lakeMat: ReturnType<typeof lavaMaterial>
  private lahar: ReturnType<typeof laharMaterial>
  private light: THREE.PointLight
  private flowLights: THREE.PointLight[] = []
  readonly heatSources = Array.from({ length: 12 }, () => ({ position: new THREE.Vector3(), radius: 0, power: 0 }))
  private temperature = 1140
  private readonly daylightUniform = { value: 1 }
  private terrain: Terrain | null = null
  private assets: AssetLibrary
  private reveal = 0
  private heat = 0
  private ventY = 0
  private craterRadius = 0
  private built = false
  private readonly contactSteam: ContactSteam
  private thermalRoutes: { points: THREE.Vector3[]; width: number; phase: number; finish:number; cursor: number }[] = []
  private thermalLake: { x: number; z: number; radius: number; painted: boolean } | null = null
  buildSeed = 1
  get surfaceHeight() { return this.built ? this.ventY : -Infinity }
  get preparing() { return this.preparation!==null }
  get longestFlowKm() {
    let longest=0
    for (const {points} of this.thermalRoutes) {
      let length=0
      for (let i=1;i<points.length;i++)
        length+=Math.hypot(points[i].x-points[i-1].x,points[i].z-points[i-1].z)
      longest=Math.max(length,longest)
    }
    return longest/1000
  }
  get audioActivity() {
    const heat = clamp(this.heat, 0, 1)
    return {
      lava: this.built && (this.lake || this.ribbons.length) ? this.reveal * heat : 0,
      lahar: this.lahars.length ? this.lahar.uniforms.uReveal.value * heat : 0,
      steam: this.contactSteam.audioActivity,
    }
  }

  constructor(private scene: THREE.Scene, assets: AssetLibrary) {
    this.assets = assets
    this.contactSteam = new ContactSteam(this.group, assets)
    this.main = lavaMaterial(assets, false)
    this.lakeMat = lavaMaterial(assets, true)
    this.lahar = laharMaterial(assets)
    this.sprayUniforms = {
      ...THREE.UniformsLib.fog,
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uScale: { value: 1200 },
      tPuff: { value: assets.puff },
    }
    this.sprayMaterial = new THREE.ShaderMaterial({
      uniforms: this.sprayUniforms,
      transparent: true,
      depthWrite: false,
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute float aAlong;
        attribute float aSeed;
        uniform float uTime;
        uniform float uReveal;
        uniform float uScale;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          float behind = uReveal - aAlong;
          float front = smoothstep(0.0, 0.03, behind) * (1.0 - smoothstep(0.12, 0.23, behind));
          float churn = fract(uTime * 0.27 + aSeed * 7.31);
          vec3 p = position + vec3(
            sin(uTime * 1.7 + aSeed * 51.0) * 18.0,
            churn * (55.0 + aSeed * 85.0),
            cos(uTime * 1.2 + aSeed * 37.0) * 18.0
          );
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((45.0 + aSeed * 95.0 + churn * 80.0) * uScale / max(-mvPosition.z, 1.0), 1.0, 200.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
          vAlpha = front * sin(churn * 3.14159) * 0.2;
          vSeed = aSeed;
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D tPuff;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          vec4 puff = texture2D(tPuff, gl_PointCoord);
          float alpha = puff.a * vAlpha;
          if (alpha < 0.003) discard;
          vec3 sediment = mix(vec3(0.14, 0.105, 0.075), vec3(0.52, 0.47, 0.38), vSeed);
          gl_FragColor = vec4(sediment * (0.65 + puff.r * 0.6), alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    })
    // Keep the default group order: a nonzero group order overrides the
    // per-object smoke ordering and can put contact steam over the ash column.
    this.group.renderOrder = 0
    scene.add(this.group)

    this.light = new THREE.PointLight(0xff5a14, 0, 6000, 2)
    this.light.position.set(0, 0, 0)
    this.light.castShadow = false
    this.group.add(this.light)
    // Fixed light count avoids shader recompilation as fronts advance/cool.
    for (let i = 0; i < 6; i++) {
      const light = new THREE.PointLight(0xff651b, 0, 1600, 2)
      this.flowLights.push(light)
      this.group.add(light)
    }

  }

  private preparation: Generator<void> | null = null

  build(...args: Parameters<LavaSystem['buildSteps']>) {
    this.reset()
    const steps = this.buildSteps(...args)
    while (!steps.next().done) { /* Synchronous diagnostics/tests only. */ }
  }

  beginBuild(...args: Parameters<LavaSystem['buildSteps']>) {
    this.reset()
    this.group.visible = false
    this.preparation = this.buildSteps(...args)
  }

  prepareStep(budgetMs = 3) {
    const deadline = performance.now() + budgetMs
    const pending = this.preparation !== null
    while (this.preparation) {
      if (this.preparation.next().done) { this.preparation = null; break }
      if (performance.now() >= deadline) break
    }
    return pending && this.preparation === null
  }

  private *buildSteps(
    terrain: Terrain,
    type: VolcanoType,
    env: EnvironmentDef,
    params: Params,
    derived: Derived,
    cameraAzimuth = 0,
  ) {
    this.terrain = terrain
    this.temperature = params.temperature
    this.buildSeed = Math.floor(Math.random() * 99999)

    const main = lavaMaterial(this.assets, false)
    main.uniforms.uBasaltField.value=type.id==='fissure' ? 1 : 0
    const lake = lavaMaterial(this.assets, true, true)
    if(env.water){
      // Drape lifts the ribbon five metres for depth precision. Test the
      // supporting terrain, not the raised display surface.
      main.uniforms.uWaterline.value=env.seaLevel+5.25
      lake.uniforms.uWaterline.value=env.seaLevel+.25
    }
    this.disposeMaterials()
    this.main = main
    this.lakeMat = lake
    this.lahar = laharMaterial(this.assets)

    const ventY = terrain.analytic(0, 0)
    this.ventY = ventY
    this.light.position.set(0, ventY + 120, 0)

    const style = derived.style
    let count = 6
    if (style === 'Hawaiian') count = Math.round(clamp(5 + Math.sqrt(derived.lavaRate) * 1.4, 6, 14))
    else if (style === 'Strombolian') count = 10
    else if (style === 'Plinian' || style === 'Ultra-Plinian') count = 4
    else if (style === 'Peléan') count = 3
    else if (style === 'Surtseyan' || style === 'Phreatic') count = 2
    if (type.id === 'cinder') count = Math.min(count, 6)
    const fissureFeeds=fieldAt(env.id).feeds
    if (type.id === 'fissure') count = fissureFeeds.length
    if (type.id === 'caldera') count = Math.max(count, 7)

    const rnd = mulberry32(1234 + this.buildSeed)
    const crater = type.profile.crater
    this.craterRadius = crater
    const hasLake = !['fissure', 'maar', 'submarine', 'dome'].includes(type.id)
    const rimFedLake = hasLake && type.id !== 'caldera'
    const outlets = type.id === 'fissure' ? [] : findRimOutlets(
      (x, z) => terrain.renderedHeight(x, z), crater, 4, hasLake ? undefined : cameraAzimuth,
      type.id === 'strato' ? 0.48 : 0.7,
    )
    // An open crater drains at its lowest lip. Forcing the third-highest
    // level suspended a horizontal shelf above the breached north apron.
    const sortedOutlets = [...outlets].sort((a, b) => a.elevation - b.elevation)
    const spillway = sortedOutlets[0]
    const pond = type.id === 'caldera'
      ? yield* planCalderaLakeSteps((x, z) => terrain.renderedHeight(x, z), crater, spillway?.elevation, cameraAzimuth,
        terrain.blastDamageValue > 0 ? calderaPit(type) : undefined)
      : null
    const lakeY = type.id === 'caldera'
      ? pond?.level ?? ventY + 3
      : hasLake && spillway
      ? spillway.elevation + 2
      : ventY + 3
    this.ventY = lakeY
    this.light.position.set(pond?.x ?? 0, lakeY + 120, pond?.z ?? 0)
    const shoreSegments = 192
    const shores = new Float32Array(shoreSegments)
    if (hasLake) {
      for (let i = 0; i < shoreSegments; i++) {
        if (i % 8 === 0) yield
        if (type.id === 'caldera') { shores[i] = pond?.radius ?? 0; continue }
        const angle = i * Math.PI * 2 / shoreSegments
        const dx = Math.cos(angle), dz = Math.sin(angle)
        let crestRadius = crater * 0.45, crestY = -Infinity
        for (let r = crater * 0.35; r <= crater * 1.45; r += 6) {
          const y = terrain.renderedHeight(dx * r, dz * r)
          if (y > crestY) { crestY = y; crestRadius = r }
        }
        // The central dome is an island, not the shoreline of the whole lake.
        // Bed clipping below removes dry ground within this outer boundary.
        // A vent pool must not include disconnected low apron patches beyond
        // its retaining lip. Downstream lava is the conforming ribbon below.
        shores[i] = type.id === 'strato' ? Math.min(crestRadius, crater * 0.65) : crestRadius
      }
    }
    const maxLen = clamp(derived.flowKm * 1000, 300, 32000)
    // Flow width tracks supply and viscosity: a Hawaiian flood is a broad
    // river, a Plinian tongue is a narrow ribbon. Individual flows vary again
    // inside that range so they never read as a row of identical stripes.
    const widthBase = clamp(64 + Math.sqrt(derived.lavaRate) * 22, 64, type.id === 'strato' ? 72 : 300)
    const contacts: SteamContact[] = []

    const owner = this
    const addFlow = function* (
      sx: number,
      sz: number,
      angle: number,
      length: number,
      width: number,
      phase: number,
      supplyEnd=0,
    ) {
      const start = new THREE.Vector3(sx, terrain.renderedHeight(sx, sz), sz)
      const pts = owner.route(start, length, angle, rnd, env, type.id, (point, atStart) => {
        contacts.push({ x: point.x, y: point.y, z: point.z, trigger: atStart ? Math.min(0.9, phase + 0.12) : 0.93 })
      })
      if (pts.length < 4) return
      if (rimFedLake) {
        // A short submerged lead-in joins the lake to the lip without ever
        // crossing the dome. Unlike a planar feed this stays on the bed.
        const distance = Math.hypot(sx, sz)
        const f = Math.max(0, distance - 45) / Math.max(1, distance)
        pts.unshift(new THREE.Vector3(sx * f, terrain.renderedHeight(sx * f, sz * f), sz * f))
      }
      // Begin at the actual lip. Radial feeds draped across the central dome
      // made bright crossing ribbons above the lake.
      const mesh = yield* owner.ribbonSteps(pts, width, rnd, owner.main.material, phase, rimFedLake)
      if (mesh) {
        // Wide Hawaiian flows can meet the sea at a margin before the
        // centreline terminates. Use the same bed cutoff as the shader.
        if(env.water && type.id==='shield'){
          const {position,uv}=mesh.geometry.attributes
          const waterline=owner.main.uniforms.uWaterline.value
          let added=0
          for(let i=0;i<position.count && added<8;i+=3){
            for(let k=0;k<3;k++){
              const a=i+k,b=i+(k+1)%3
              const h=position.getY(a)-waterline,d=waterline-position.getY(b)
              if(h<=0 || d<0) continue
              const t=h/(h+d)
              const x=position.getX(a)*(1-t)+position.getX(b)*t
              const z=position.getZ(a)*(1-t)+position.getZ(b)*t
              const arrival=phase+(1-phase)*(uv.getY(a)*(1-t)+uv.getY(b)*t)
              const trigger=Math.min(.97,arrival)
              const nearby=contacts.find(c=>Math.hypot(c.x-x,c.z-z)<120)
              if(nearby) nearby.trigger=Math.min(nearby.trigger,trigger)
              else {
                contacts.push({x,y:env.seaLevel+4,z,trigger})
                added++
              }
              break
            }
          }
        }
        if (supplyEnd>0) mesh.geometry.setAttribute('aSupplyEnd',new THREE.BufferAttribute(
          new Float32Array(mesh.geometry.attributes.position.count).fill(supplyEnd),1))
        owner.ribbons.push(mesh)
        owner.group.add(mesh)
        owner.thermalRoutes.push({ points: pts, width, phase, finish:supplyEnd || 1, cursor: 0 })
      }
    }

    // Outlets submerged under the lake surface overflow; the rest stay dry.
    const overflowing = rimFedLake
      ? sortedOutlets.filter(o => o.elevation <= lakeY)
      : outlets
    const dryOutlets = rimFedLake
      ? sortedOutlets.filter(o => o.elevation > lakeY)
      : []
    // One ribbon per outlet; duplicates z-fight and obscure the channels.
    if (hasLake) count = overflowing.length
    for (let i = 0; i < count; i++) {
      let angle = i === 0 ? cameraAzimuth : rnd() * Math.PI * 2
      let sx = 0
      let sz = 0
      if (type.id === 'fissure') {
        const feed=fissureFeeds[i]
        const {width,length}=fissureBudget(derived.lavaRate,params.duration,feed)
        const phase=Math.max(0,riftFlowPhase(feed.start))
        const finish=Math.min(1,riftFlowPhase(feed.end)+.06)
        yield* addFlow(feed.x,feed.z,0,Math.min(length,maxLen),width,phase,finish)
        continue
      } else {
        const outlet = overflowing.length
          ? overflowing[i % overflowing.length]
          : outlets[i % outlets.length]
        sx = outlet.x
        sz = outlet.z
        angle = outlet.angle
      }
      const stratoStream = hasLake && type.id === 'strato'
      const length = Math.max(stratoStream ? 1400 : 300, maxLen * (0.4 + rnd() * 0.9))
      const width = widthBase * (stratoStream ? [1, 0.88, 0.92][i % 3] : i === 0 ? 1.15 : 0.4 + rnd() * 1.15)
      const phase = stratoStream ? i * 0.025 : i === 0 ? 0 : rnd() * 0.2
      yield* addFlow(sx, sz, angle, length, width, phase)
      // A main flow often splits into a narrower distributary.
      if (!hasLake && rnd() < 0.55) {
        yield* addFlow(
          sx,
          sz,
          angle + (rnd() - 0.5) * 1.15,
          length * (0.45 + rnd() * 0.45),
          width * (0.3 + rnd() * 0.32),
          phase + 0.08 + rnd() * 0.12,
        )
      }
    }

    // Molten pool in the mouth. Every style with a real crater gets one, so
    // there is always lava visible at the vent even before the flows arrive.
    if (hasLake && (type.id !== 'caldera' || pond)) {
      const source = lakeSurfaceGeometry(shores)
      let geo: THREE.BufferGeometry
      try {
        geo = yield* clipLakeToBedSteps(source,
          (x, z) => terrain.renderedHeight(x + (pond?.x ?? 0), z + (pond?.z ?? 0)), lakeY)
      } finally {
        source.dispose()
      }
      const m = new THREE.Mesh(geo, this.lakeMat.material)
      m.position.set(pond?.x ?? 0, lakeY, pond?.z ?? 0)
      this.lake = m
      this.group.add(m)
      this.thermalLake = { x: m.position.x, z: m.position.z,
        radius: Math.max(...shores) + 100, painted: false }
    }

    // Show the main flows as soon as they are built. Mud routing follows long
    // drainage valleys and takes noticeably longer to prepare; the eruption
    // must not stay bare while the lahars finish.
    this.contactSteam.build(contacts)
    this.setReveal(0)
    this.setHeat(0)
    this.built = true
    this.group.visible = true

    // This model's lahars are snowmelt mixed with ash and rock. Their drainage
    // routes are independent of lava; real lahars can also have rain/lake sources.
    const summitSnow = hasSummitSnow(env, type, params)
    if (summitSnow && type.id !== 'fissure' && type.id !== 'maar') {
      const n = type.id === 'strato' ? 3 : 2
      const laharSize = laharDimensions(maxLen, widthBase, env.snow)
      const laharWidth = laharSize.width
      // Snowmelt can drain from any snow-covered flank, so search the whole
      // circumference instead of only the lake outlet. Keep the longest runs
      // that are far apart: mud follows its own valleys, and a lahar should
      // not end as a stub because one basin happened to be enclosed.
      const distance = Math.max(crater * 2.1, 900)
      const target = laharSize.length * 0.95
      const routeFrom = function* (baseAngle: number) {
        let startAngle = baseAngle
        let sx = Math.cos(startAngle) * distance
        let sz = Math.sin(startAngle) * distance
        let sy = terrain.renderedHeight(sx, sz)
        for (let k = -3; k <= 3; k++) {
          if (!k) continue
          const a = baseAngle + k * 0.045
          const x = Math.cos(a) * distance, z = Math.sin(a) * distance
          const y = terrain.renderedHeight(x, z)
          if (y < sy) { startAngle = a; sx = x; sz = z; sy = y }
        }
        const start = new THREE.Vector3(sx, sy, sz)
        const drainage = yield* laharRouteSteps((x, z) => terrain.renderedHeight(x, z),
          start, target, env.water ? env.seaLevel + 1 : -Infinity)
        return drainage.map(p => new THREE.Vector3(p.x, p.y, p.z))
      }
      const candidates: { angle: number; reach: number; pts: THREE.Vector3[] }[] = []
      for (let k = 0; k < 8; k++) {
        const angle = k / 8 * Math.PI * 2
        const pts = yield* routeFrom(angle)
        if (pts.length < 4) continue
        const first = pts[0], last = pts[pts.length - 1]
        candidates.push({ angle, reach: Math.hypot(last.x - first.x, last.z - first.z), pts })
      }
      const nearLava = (a: number) => outlets.some(o =>
        Math.abs(Math.atan2(Math.sin(o.angle - a), Math.cos(o.angle - a))) < 0.5)
      // Slightly prefer gullies away from the visible lava spill, and rank by
      // how far the mud actually leaves the edifice.
      candidates.sort((a, b) =>
        (b.reach - (nearLava(b.angle) ? 900 : 0)) - (a.reach - (nearLava(a.angle) ? 900 : 0)))
      const gap = (a: number, s: { angle: number }) =>
        Math.abs(Math.atan2(Math.sin(a - s.angle), Math.cos(a - s.angle)))
      const endGap = (a: (typeof candidates)[number], b: (typeof candidates)[number]) => {
        const pa = a.pts[a.pts.length - 1], pb = b.pts[b.pts.length - 1]
        return Math.hypot(pa.x - pb.x, pa.z - pb.z)
      }
      const chosen: typeof candidates = []
      for (const c of candidates) {
        if (chosen.length >= n) break
        if (chosen.some(s => gap(c.angle, s) < 1.0)) continue
        // Separate destinations as well as sources: on this terrain several
        // gullies can funnel into one basin, which would read as a single
        // river rather than distinct lahars.
        if (chosen.some(s => endGap(c, s) < 2800)) continue
        if (c.reach < 1400 && chosen.length) continue
        chosen.push(c)
      }
      // Even an unusually enclosed flank keeps its mud hazard; relax the
      // separation only if the best runs were too close together.
      for (const c of candidates) {
        if (chosen.length >= n) break
        if (chosen.includes(c)) continue
        if (chosen.some(s => gap(c.angle, s) < 0.7)) continue
        if (chosen.some(s => endGap(c, s) < 1600)) continue
        chosen.push(c)
      }
      for (let i = 0; i < chosen.length; i++) {
        const pts = chosen[i].pts
        const mesh = yield* this.ribbonSteps(
          pts,
          laharWidth * (0.7 + rnd() * 0.7),
          rnd,
          this.lahar.material,
          0.04 + i * 0.07,
        )
        if (mesh) {
          this.lahars.push(mesh)
          this.group.add(mesh)
          this.addLaharSpray(pts, laharWidth, rnd)
        }
      }
    }
  }

  private addLaharSpray(pts: THREE.Vector3[], width: number, rnd: () => number) {
    const positions: number[] = []
    const along: number[] = []
    const seeds: number[] = []
    for (let i = 1; i < pts.length; i += 3) {
      const prev = pts[i - 1]
      const next = pts[Math.min(pts.length - 1, i + 1)]
      const dx = next.x - prev.x, dz = next.z - prev.z
      const len = Math.hypot(dx, dz) || 1
      for (let j = 0; j < 3; j++) {
        const offset = (rnd() - 0.5) * width * 0.65
        const x = pts[i].x - dz / len * offset
        const z = pts[i].z + dx / len * offset
        positions.push(x, this.terrain!.renderedHeight(x, z) + 12, z)
        along.push(i / (pts.length - 1))
        seeds.push(rnd())
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1))
    geometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1))
    const points = new THREE.Points(geometry, this.sprayMaterial)
    points.frustumCulled = false
    points.renderOrder = 4
    this.laharSpray.push(points)
    this.group.add(points)
  }

  private route(
    start: THREE.Vector3,
    maxLen: number,
    angle: number,
    rnd: () => number,
    env: EnvironmentDef,
    kind: string,
    onWater?: (point: THREE.Vector3, atStart: boolean) => void,
  ) {
    const terrain = this.terrain!
    const pts: THREE.Vector3[] = [start.clone()]
    const step = 26
    let dirX = Math.cos(angle)
    let dirZ = Math.sin(angle)
    let p = start.clone()
    if (isWaterContact(env, p.x, p.z, p.y)) {
      const ground = terrain.renderedHeight(p.x, p.z)
      onWater?.(new THREE.Vector3(p.x, env.water && ground <= env.seaLevel + 10 ? env.seaLevel + 4 : ground + 5, p.z), true)
      return pts
    }
    if (kind==='fissure') {
      const run=fissureRunout((x,z)=>terrain.renderedHeight(x,z),start.x,start.z,maxLen)
      for (const {x,z} of run.slice(1)) {
        const y=terrain.renderedHeight(x,z)
        if (isWaterContact(env,x,z,y)) {
          onWater?.(new THREE.Vector3(x,env.water && y<=env.seaLevel+1.5 ? env.seaLevel+4 : y+5,z),false)
          break
        }
        pts.push(new THREE.Vector3(x,y,z))
      }
    }
    const maxSteps = kind==='fissure' ? 0 : Math.min(880, Math.ceil(maxLen / step))

    for (let s = 0; s < maxSteps; s++) {
      const e = 32
      const h = terrain.analytic(p.x, p.z)
      const gx = (terrain.analytic(p.x + e, p.z) - terrain.analytic(p.x - e, p.z)) / (2 * e)
      const gz = (terrain.analytic(p.x, p.z + e) - terrain.analytic(p.x, p.z - e)) / (2 * e)
      const glen = Math.hypot(gx, gz) || 1
      let dx = -gx / glen
      let dz = -gz / glen

      const rlen = Math.hypot(p.x, p.z) || 1
      // A new vent is a local minimum: an unconstrained gradient turns a
      // spill back into the pool and folds the ribbon into bright loops.
      const outward = kind === 'strato' && rlen < this.craterRadius * 2 ? 1.3 : 0.6
      dx = dx * 0.8 + (p.x / rlen) * outward + (rnd() - 0.5) * 0.32
      dz = dz * 0.8 + (p.z / rlen) * outward + (rnd() - 0.5) * 0.32

      dirX = dirX * 0.62 + dx * 0.38
      dirZ = dirZ * 0.62 + dz * 0.38
      const dl = Math.hypot(dirX, dirZ) || 1
      dirX /= dl
      dirZ /= dl

      p = p.clone().add(new THREE.Vector3(dirX * step, 0, dirZ * step))
      const nh = env.water ? terrain.renderedHeight(p.x,p.z) : terrain.analytic(p.x, p.z)
      if (isWaterContact(env, p.x, p.z, nh)) {
        const sea = env.water && nh <= env.seaLevel + 1.5
        if(sea) { p.y=nh; pts.push(p.clone()) }
        onWater?.(new THREE.Vector3(p.x, sea ? env.seaLevel + 4 : terrain.renderedHeight(p.x, p.z) + 5, p.z), false)
        break
      }
      p.y = terrain.renderedHeight(p.x, p.z)
      pts.push(p.clone())

      const dist = Math.hypot(p.x - start.x, p.z - start.z)
      if (dist > maxLen) break
    }
    // Smooth route jitter before generating cross-sections: sudden bends
    // fold a wide ribbon over itself and produce a second kind of flicker.
    for (let pass = 0; pass < 4; pass++) {
      const previous = pts.map(p => p.clone())
      for (let i = 1; i < pts.length - 1; i++) {
        pts[i].x = (previous[i - 1].x + previous[i].x * 2 + previous[i + 1].x) / 4
        pts[i].z = (previous[i - 1].z + previous[i].z * 2 + previous[i + 1].z) / 4
        pts[i].y = terrain.renderedHeight(pts[i].x, pts[i].z)
      }
    }
    return pts
  }

  private *ribbonSteps(
    pts: THREE.Vector3[],
    width: number,
    rnd: () => number,
    material: THREE.Material = this.main.material,
    phase = 0,
    connected = false,
  ) {
    const n = pts.length
    if (n < 4) return null
    const total = pts.reduce((acc, p, i) => {
      if (i === 0) return acc
      return acc + p.distanceTo(pts[i - 1])
    }, 0)
    if (total < 30) return null

    const columns = Math.max(9, Math.min(25, Math.ceil(width / 18) | 1))
    const positions = new Float32Array(n * columns * 3)
    const uvs = new Float32Array(n * columns * 2)
    const metric = new Float32Array(n * columns * 2)
    const phases = new Float32Array(n * columns)
    const indices: number[] = []
    let acc = 0

    for (let i = 0; i < n; i++) {
      if (i % 8 === 0) yield
      const prev = pts[Math.max(0, i - 1)]
      const next = pts[Math.min(n - 1, i + 1)]
      const tx = next.x - prev.x
      const tz = next.z - prev.z
      const tl = Math.hypot(tx, tz) || 1
      const px = -tz / tl
      const pz = tx / tl
      if (i > 0) acc += pts[i].distanceTo(pts[i - 1])
      const t = i / (n - 1)
      const sourceDistance = Math.min(1, acc / Math.max(40, width * 0.65))
      const roundedSource = connected
        ? 1 : Math.sqrt(Math.max(0, 1 - (1 - sourceDistance) ** 2))
      const muddy = material === this.lahar.material
      const taper = (muddy ? .65 + .55 * smoothstep(0, 1, t)
        : 1 - Math.pow(t, 2.1) * .72) * roundedSource
      // Two independent edges with coherent noise: lava lobes out around
      // obstacles and leaves a ragged, cooled margin instead of a clean
      // parallel-sided strip.
      const edgeNoise = fbm2(pts[i].x * 0.0045, pts[i].z * 0.0045, 3, 2.05, 0.5, 17)
      const wobble = 1 + Math.sin(acc * 0.006 + width * 0.02) * 0.12
      const half = (width * taper * wobble) / 2
      let halfL = half * (0.68 + edgeNoise * 0.7)
      let halfR = half * (0.68 + (1 - edgeNoise) * 0.7)
      if (muddy) {
        const bank = (extent: number, sign: number) => {
          const level = pts[i].y + Math.min(30, 8 + width * .025)
          if (this.terrain!.renderedHeight(pts[i].x + px * extent * sign,
            pts[i].z + pz * extent * sign) <= level) return extent
          let low = 0, high = extent
          for (let k = 0; k < 6; k++) {
            const mid = (low + high) / 2
            if (this.terrain!.renderedHeight(pts[i].x + px * mid * sign,
              pts[i].z + pz * mid * sign) <= level) low = mid
            else high = mid
          }
          return low
        }
        halfL = bank(halfL, 1); halfR = bank(halfR, -1)
      }
      for (let j = 0; j < columns; j++) {
        const across = j / (columns - 1)
        const offset = halfL * (1 - across) - halfR * across
        const x = pts[i].x + px * offset
        const z = pts[i].z + pz * offset
        const v = i * columns + j
        positions[v * 3] = x
        positions[v * 3 + 1] = this.terrain!.renderedHeight(x, z) +
          (material === this.main.material ? 10 : 7) + Math.sin(across * Math.PI) * 3
        positions[v * 3 + 2] = z
        uvs[v * 2] = across
        uvs[v * 2 + 1] = t
        metric[v * 2] = (halfL + halfR) * across
        metric[v * 2 + 1] = acc
        phases[v] = phase
        if (i < n - 1 && j < columns - 1) {
          indices.push(v, v + columns, v + 1, v + 1, v + columns, v + columns + 1)
        }
      }
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geo.setAttribute('aMetric', new THREE.BufferAttribute(metric, 2))
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    geo.setAttribute('aShore', new THREE.BufferAttribute(new Float32Array(n * columns), 1))
    geo.setIndex(indices)
    geo.computeVertexNormals()

    let surface: THREE.BufferGeometry
    try {
      surface = yield* drapeGeometrySteps(geo, (a, b, c, d) => this.terrain!.iterateSurfaceTriangles(a, b, c, d),
        material === this.main.material ? 5 : 6)
    } finally {
      geo.dispose()
    }
    const mesh = new THREE.Mesh(surface, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    return mesh
  }

  setReveal(v: number) {
    this.reveal = clamp(v, 0, 1)
    this.main.uniforms.uReveal.value = this.reveal
    this.lakeMat.uniforms.uReveal.value = clamp(this.reveal * 5, 0, 1)
    // Lahars lag the lava: the snow has to melt and mix before the flow front
    // reaches the gullies.
    this.lahar.uniforms.uReveal.value = clamp((this.reveal - 0.05) / 0.55, 0, 1)
    this.sprayUniforms.uReveal.value = this.lahar.uniforms.uReveal.value
    for (const flow of this.thermalRoutes) {
      const local = clamp((this.reveal - flow.phase) / Math.max(.001, flow.finish - flow.phase), 0, 1)
      if (local <= 0) continue
      const last = Math.floor(local * (flow.points.length - 1))
      while (flow.cursor <= last) {
        const p = flow.points[flow.cursor++]
        this.terrain?.meltSnowAlongLava(p.x, p.z, Math.max(120, flow.width * 1.3))
      }
    }
    if (this.thermalLake && !this.thermalLake.painted && this.reveal > .005) {
      this.terrain?.meltSnowAlongLava(this.thermalLake.x, this.thermalLake.z, this.thermalLake.radius)
      this.thermalLake.painted = true
    }
  }

  setHeat(v: number) {
    this.heat = clamp(v, 0, 1.4)
    this.terrain?.setLavaHeat(this.heat)
    this.main.uniforms.uHeat.value = this.heat
    this.lakeMat.uniforms.uHeat.value = this.heat
    const thermal = lavaRadiance(this.heat, this.temperature)
    for (const m of [this.main, this.lakeMat]) {
      m.uniforms.uRadiance.value = thermal.power
      m.uniforms.uTemperature.value = thermal.celsius
    }
    this.light.intensity = thermal.power * this.reveal * 2.3e5
  }

  setDaylight(value: number) {
    this.daylightUniform.value = value
    this.main.uniforms.uDaylight.value = value
    this.lakeMat.uniforms.uDaylight.value = value
    this.contactSteam.setDaylight(value)
    // Materials are replaced when an eruption's preparation starts.
    for (const mesh of this.lahars) linkDaylight(mesh, this.daylightUniform)
    for (const points of this.laharSpray) linkDaylight(points, this.daylightUniform)
  }

  setSmokeLighting(lighting: SmokeLighting) {
    this.contactSteam.setLighting(lighting)
  }

  update(time: number, pointScale = 1200) {
    this.main.uniforms.uTime.value = time
    this.lakeMat.uniforms.uTime.value = time
    this.lahar.uniforms.uTime.value = time
    this.sprayUniforms.uTime.value = time
    this.sprayUniforms.uScale.value = pointScale
    this.contactSteam.update(time, this.reveal, this.heat, pointScale)
    const thermal = lavaRadiance(this.heat, this.temperature)
    const power = thermal.power * (this.built ? this.reveal : 0)
    this.light.intensity = power * 2.3e5 * (0.94 + 0.06 * Math.sin(time * 8.2))
    this.light.color.setRGB(1, .12 + thermal.warmth * .3, .015 + thermal.warmth * .05)
    for (let i = 0; i < this.heatSources.length; i++) {
      const source = this.heatSources[i]
      source.power = 0
      const flow = this.thermalRoutes[Math.floor(i / 3) % Math.max(1, this.thermalRoutes.length)]
      if (flow?.points.length) {
        const local = clamp((this.reveal - flow.phase) / Math.max(.001, flow.finish - flow.phase), 0, 1)
        const index = Math.floor(local * (.2 + (i % 3) * .36) * (flow.points.length - 1))
        source.position.copy(flow.points[index])
        source.position.y += 20
        source.radius = Math.max(80, flow.width * 2)
        source.power = power * Math.min(1, local * 10)
      }
      if (i === 0 && this.thermalLake) {
        source.position.copy(this.light.position)
        source.radius = Math.max(100, this.thermalLake.radius)
        source.power = power
      }
    }
    for (let i = 0; i < this.flowLights.length; i++) {
      const source = this.heatSources[i * 2]
      const light = this.flowLights[i]
      light.position.copy(source.position)
      light.intensity = source.power * 1.8e5
      light.distance = Math.max(500, source.radius * 5)
      light.color.copy(this.light.color)
    }
  }

  reset() {
    this.preparation?.return(undefined)
    this.preparation = null
    this.group.visible = true
    this.contactSteam.clear()
    this.thermalRoutes = []
    this.thermalLake = null
    this.terrain?.clearLavaHeat()
    for (const m of this.ribbons) {
      this.group.remove(m)
      m.geometry.dispose()
    }
    this.ribbons = []
    for (const m of this.lahars) {
      this.group.remove(m)
      m.geometry.dispose()
    }
    this.lahars = []
    for (const points of this.laharSpray) {
      this.group.remove(points)
      points.geometry.dispose()
    }
    this.laharSpray = []
    if (this.lake) {
      this.group.remove(this.lake)
      this.lake.geometry.dispose()
      this.lake = null
    }
    this.setReveal(0)
    this.setHeat(0)
    for (const light of this.flowLights) light.intensity = 0
    for (const source of this.heatSources) source.power = 0
    this.built = false
  }

  private disposeMaterials() {
    this.main.material.dispose()
    this.lakeMat.material.dispose()
    this.lahar.material.dispose()
  }

  dispose() {
    this.reset()
    this.disposeMaterials()
    this.sprayMaterial.dispose()
    this.contactSteam.dispose()
    this.scene.remove(this.group)
    this.light.dispose()
    for (const light of this.flowLights) light.dispose()
  }
}
