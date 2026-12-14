import * as THREE from 'three'
import type { EnvironmentDef, Params, VolcanoType } from '../sim/data'
import type { Derived } from '../sim/physics'
import { clamp, fbm2, mulberry32, smoothstep } from '../lib/noise'
import { lavaBanks } from '../sim/lavaChannel'
import type { AssetLibrary } from './textures'
import type { Terrain } from './terrain'
import type { Forest } from './forest'
import { laharDimensions, laharProfile, laharRouteSteps, lavaSnowContact, meltCatchment, meltTributary } from '../sim/lahar'
import { debrisMaterial, laharDebris } from './laharDebris'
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

function lavaMaterial(assets: AssetLibrary, lake = false) {
  const uniforms: Record<string, THREE.IUniform> = {
    ...THREE.UniformsLib.fog,
    uTime: { value: 0 },
    uHeat: { value: 0 },
    uRadiance: { value: 0 },
    uBasaltField: { value: 0 },
    uWaterline: { value: -1e6 },
    uTemperature: { value: 1140 },
    uDaylight: { value: 1 },
    uReveal: { value: 0 },
    uLake: { value: lake ? 1 : 0 },
    tCrust: { value: assets.crust },
    uSeed: { value: Math.random() * 10 },
  }
  const material = new THREE.ShaderMaterial({
    defines: lake ? { LAVA_CRUST: 1 } : { LAVA_CRUST: 1, ROUTED_LAVA: 1, ERUPTION_CHANNEL: 1 },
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
    uSun: { value: new THREE.Vector3(0,1,0) },
    uSunColor: { value: new THREE.Color() },
    uSnowLine: { value: 0 },
    tCrust: { value: assets.crust },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec2 aMetric;
      attribute float aPhase;
      attribute float aShore;
      varying vec2 vUv;
      varying vec2 vMetric;
      varying float vRunout;
      varying float vAge;
      varying vec3 vWorld;
      uniform float uTime;
      void main() {
        vUv = uv;
        vMetric = aMetric;
        vRunout=aShore;
        float edge=abs(uv.x*2.-1.);
        vAge=uTime-aPhase-uv.y-.18*edge*edge;
        float head=1.-smoothstep(.04,.65,abs(vAge-.14));
        float flow=1.-smoothstep(2.,7.,vAge);
        float run=min(vAge,7.);
        float swell=sin(aMetric.y*.046-run*1.9+sin(aMetric.x*.09));
        vec3 p=position;
        // A blunt boulder-rich head followed by a thinner slurry. The high
        // water mark survives as two low levees after the core drains.
        float load=.10+.90*smoothstep(-40.,850.,aMetric.y);
        p.y+=load*((1.-edge*edge)*(.4+flow*(1.9+.6*swell)+head*4.2)
           +smoothstep(.55,.84,edge)*(1.-smoothstep(.84,1.,edge))*1.35);
        vWorld=p;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      #include <fog_pars_fragment>
      varying vec2 vUv;
      varying vec2 vMetric;
      varying float vRunout;
      varying float vAge;
      varying vec3 vWorld;
      uniform vec3 uSun,uSunColor;
      uniform float uSnowLine;
      uniform sampler2D tCrust;
      // Kilometres of downstream coordinates lose their fractional bits
      // in a large-multiplier float hash. Hash lattice corners as integers.
      float mudHash(ivec2 cell) {
        uint h=uint(cell.x)*1597334677u+uint(cell.y)*3812015801u;
        h=(h^(h>>16u))*2246822519u;
        h=(h^(h>>13u))*3266489917u;
        return float(h^(h>>16u))*(1./4294967296.);
      }
      float vnoise(vec2 p){
        ivec2 i=ivec2(floor(p));
        vec2 f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(mudHash(i),mudHash(i+ivec2(1,0)),f.x),
          mix(mudHash(i+ivec2(0,1)),mudHash(i+ivec2(1,1)),f.x),f.y);
      }
      void main() {
        vec3 n=cross(dFdx(vWorld),dFdy(vWorld));
        n*=inversesqrt(max(dot(n,n),1.e-12));
        if(n.y<0.)n=-n;
        float edge=abs(2.*vUv.x-1.);
        float bed=vnoise(vWorld.xz*.043);
        float age=vAge+.092*(bed-.5);
        if(age<0. || edge>.88+.12*bed || vRunout<edge*edge*85.+bed*24.) discard;
        float snow=smoothstep(uSnowLine-310.,uSnowLine+240.,vWorld.y+95.*(bed-.5));
        float load=smoothstep(-65.,830.,vMetric.y+bed*55.);
        if(edge>mix(.17,1.,smoothstep(0.,.55,age))+load*.72) discard;
        float bank=smoothstep(.63,.91,edge+.14*(bed-.5));
        float head=1.-smoothstep(.06,.57,age);
        float flow=(1.-smoothstep(2.,7.,age))*(1.-bank*.92);
        // Time integral of a waning velocity, so grains come to rest without
        // sliding backwards. The centre runs faster than the coarse margins.
        float t=clamp(age/7.,0.,1.);
        float travel=7.*t*(1.-.5*t)*(19.-9.*edge*edge);
        vec2 q=vec2(vMetric.x,vMetric.y-travel);
        float roll=vnoise(q*vec2(.032,.051));
        float silt=vnoise(q*vec2(.125,.022)+vec2(roll*2.,bed));
        vec3 grit=texture2D(tCrust,q*.034+roll*.065).rgb;
        float gravel=texture2D(tCrust,vWorld.xz*.093).b;
        float wet=flow*(.72+.28*roll);
        vec3 mud=mix(vec3(.062,.044,.031),vec3(.235,.164,.102),.56*roll+.44*silt);
        vec3 till=mix(vec3(.076,.064,.053),vec3(.28,.236,.189),gravel);
        vec3 col=mix(till,mud,wet)*(1.+(grit.r-.19)*2.6);
        // Sediment-laden foam gathers in broken seams on the head and
        // against banks; low-gradient water behind it stays dark and glossy.
        float curl=vnoise(q*vec2(.22,.10)+vec2(roll*3.,silt*1.75));
        // Break the smooth velocity field into fine-scale boiling crests
        // and angular gravel. Filter subpixel grains on distant reaches.
        float detail=1.-smoothstep(.25,1.8,length(fwidth(q)));
        mat2 turn=mat2(.8,.6,-.6,.8);
        float grain=vnoise(turn*q*1.75+vec2(curl,roll)*2.);
        float ripple=vnoise(turn*(q*vec2(.45,.84))+2.*vec2(roll,silt));
        float seam=1.-smoothstep(.008,.095,abs(silt*.46+curl*.25+roll*.19+ripple*.1-.58));
        float foam=seam*smoothstep(.36,.83,roll+.46*(curl-.5))*smoothstep(.24,.84,ripple);
        col*=1.+(grain-.5)*detail*.48+(ripple-.5)*.36;
        col=mix(col,vec3(.042,.036,.032),smoothstep(.66,.84,grain)*detail*(.5+bank*.4));
        col=mix(col,vec3(.47,.377,.276),foam*flow*(.32+.61*head+.18*bank));
        // Water initially carries granulated ice and ash. Coarse sediment
        // takes over as the small rills coalesce and scour the channel bed.
        float slush=snow*(1.-load);
        vec3 runoff=mix(vec3(.047,.072,.079),vec3(.205,.239,.235),silt*.7+roll*.3);
        col=mix(col,runoff,slush*.86);
        float ice=smoothstep(.56,.77,.5*curl+.3*grain+.2*roll);
        col=mix(col,vec3(.64,.72,.76),slush*flow*(.64*ice+.32*foam));
        float lip=smoothstep(.7,.94,edge+.17*(bed-.5))*snow;
        col=mix(col,vec3(.33,.37,.4)*(.54+.67*gravel),lip*(.56+.39*slush));
        n=normalize(n+vec3(grit.b+ripple-1.,0.,silt+(grain-.5)*detail-.5)*(.24+.61*flow));
        vec3 view=normalize(cameraPosition-vWorld);
        float glint=pow(max(0.,dot(reflect(-uSun,n),view)),26.);
        col*=.58+.65*max(0.,dot(n,uSun));
        col+=wet*(uSunColor*glint*.39+vec3(.066,.078,.09)*pow(1.-clamp(dot(n,view),0.,1.),3.));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
  return { material, uniforms }
}

export class LavaSystem {
  group = new THREE.Group()
  private ribbons: THREE.Mesh[] = []
  private lahars: THREE.Mesh[] = []
  private laharSpray: THREE.Points[] = []
  private debris: THREE.Mesh[] = []
  private debrisMat: THREE.ShaderMaterial
  private laharStart?: number
  private lastUpdate?:number
  private lastArrival=0
  private scour:{points:THREE.Vector3[];arrival:Float32Array;radius:Float32Array;start:number;cursor:number}[]=[]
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
      lahar: this.lahars.length ? smoothstep(0,1,this.lahar.uniforms.uTime.value) *
        (1-smoothstep(this.lastArrival,this.lastArrival+7,this.lahar.uniforms.uTime.value)) : 0,
      steam: this.contactSteam.audioActivity,
    }
  }

  constructor(private scene: THREE.Scene, assets: AssetLibrary, private forest?: Forest) {
    this.contactSteam = new ContactSteam(this.group, assets)
    this.main = lavaMaterial(assets, false)
    this.lakeMat = lavaMaterial(assets, true)
    this.lahar = laharMaterial(assets)
    this.debrisMat=debrisMaterial(this.lahar.uniforms,this.daylightUniform)
    this.sprayUniforms = {
      ...THREE.UniformsLib.fog,
      uTime: this.lahar.uniforms.uTime,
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
        uniform float uScale;
        varying float vAlpha;
        varying float vSeed;
        void main() {
          float behind = uTime - aAlong;
          float front = smoothstep(0.,.1,behind)*(1.-smoothstep(.35,2.4,behind));
          float churn = fract(behind*1.16+aSeed*7.31);
          vec3 p = position + vec3(
            sin(aSeed*51.)*churn*6.,
            4.*churn*(1.-churn)*(2.+aSeed*7.),
            cos(aSeed*37.)*churn*6.
          );
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((5.+aSeed*13.+churn*9.)*uScale/max(-mvPosition.z,1.),1.,96.);
          gl_Position = projectionMatrix * mvPosition;
          if(front<=0.) gl_Position=vec4(2.,2.,2.,1.);
          #include <fog_vertex>
          vAlpha = front * sin(churn * 3.14159) * .48;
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
    // Bind before program warmup, not on the first visible eruption frame.
    const proxy=new THREE.Mesh(new THREE.BufferGeometry(),[this.lahar.material,this.sprayMaterial])
    linkDaylight(proxy,this.daylightUniform)
    proxy.geometry.dispose()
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
  get flowMaterial() { return this.main.material }
  get mudMaterial() { return this.lahar.material }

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
    advanceSeconds = 0,
  ) {
    this.terrain = terrain
    this.temperature = params.temperature
    this.buildSeed = Math.floor(Math.random() * 99999)

    const main = this.main, lake = this.lakeMat
    main.uniforms.uSeed.value=Math.random()*10
    lake.uniforms.uSeed.value=Math.random()*10
    main.uniforms.uBasaltField.value=type.id==='fissure' ? 1 : 0
    // Drape lifts the ribbon five metres for depth precision.
    main.uniforms.uWaterline.value=env.water ? env.seaLevel+5.25 : -1e6
    lake.uniforms.uWaterline.value=env.water ? env.seaLevel+.25 : -1e6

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
    const strato=type.id==='strato'
    const outlets = type.id === 'fissure' ? [] : findRimOutlets(
      (x, z) => terrain.renderedHeight(x, z), crater, strato ? 6 : 4, hasLake ? undefined : cameraAzimuth,
      strato ? .25 : .7,
    )
    // A sustained surge can overtop nearby saddles within its flow depth.
    // Never lift the entire lake to reach a high, dry part of the rim.
    const sortedOutlets = [...outlets].sort((a, b) => a.elevation - b.elevation)
    const spillway = sortedOutlets[0]
    const pond = type.id === 'caldera'
      ? yield* planCalderaLakeSteps((x, z) => terrain.renderedHeight(x, z), crater, spillway?.elevation, cameraAzimuth,
        terrain.blastDamageValue > 0 ? calderaPit(type) : undefined)
      : null
    const lakeY = type.id === 'caldera'
      ? pond?.level ?? ventY + 3
      : hasLake && spillway
      ? spillway.elevation + (strato ? 15 : 4)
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
        if(strato){
          // Stop at the first dry bank. In the open breach, fade the lake
          // into the incoming streams rather than spanning the lower apron.
          const limit=crater*(.68+.29*(fbm2(dx*3,dz*3,3,2,.5,57)-.5))
          let r=crater*.16
          while(r<limit && terrain.renderedHeight(dx*r,dz*r)<lakeY) r+=6
          shores[i]=Math.min(r+6,limit)
          continue
        }
        let crestRadius = crater * 0.45, crestY = -Infinity
        for (let r = crater * 0.35; r <= crater * 1.45; r += 6) {
          const y = terrain.renderedHeight(dx * r, dz * r)
          if (y > crestY) { crestY = y; crestRadius = r }
        }
        // The central dome is an island, not the shoreline of the whole lake.
        // Bed clipping below removes dry ground within this outer boundary.
        // A vent pool must not include disconnected low apron patches beyond
        // its retaining lip. Downstream lava is the conforming ribbon below.
        shores[i] = crestRadius
      }
      if(strato){
        // A single ray can see past a boulder to the far bank. Limit how
        // fast the shoreline can extend past its neighbours to avoid spikes.
        const banks=shores.slice()
        for(let i=0;i<shoreSegments;i++){
          for(let j=-8;j<=8;j++){
            const near=banks[(i+j+shoreSegments)%shoreSegments]
            shores[i]=Math.min(shores[i],near+crater*.029*Math.abs(j))
          }
        }
      }
    }
    const maxLen = clamp(derived.flowKm * 1000, 300, 32000)
    // Flow width tracks supply and viscosity: a Hawaiian flood is a broad
    // river, a Plinian tongue is a narrow ribbon. Individual flows vary again
    // inside that range so they never read as a row of identical stripes.
    const widthBase = clamp(64 + Math.sqrt(derived.lavaRate) * 22, 64, strato ? 120 : 300)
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
      const length = strato ? Math.max(1950+850*rnd(),maxLen*(.8+.55*rnd()))
        : Math.max(300,maxLen*(.52+rnd()*.92))
      const width = widthBase * (strato ? (i===0 ? 1.22 : .78+rnd()*.32) : i === 0 ? 1.25 : .55 + rnd() * 1.1)
      const phase = strato ? i * .037 : i === 0 ? 0 : rnd() * 0.2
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
          (x, z) => terrain.renderedHeight(x + (pond?.x ?? 0), z + (pond?.z ?? 0)), lakeY,
          strato ? crater*.16 : 0)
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
    this.contactSteam.build(contacts,env.snow>0)
    this.setReveal(0)
    this.setHeat(0)
    this.built = true
    this.group.visible = true

    // Hot lava and eruption-heated catchments can both release snowmelt.
    const summitSnow = hasSummitSnow(env, type, params)
    this.lahar.uniforms.uSnowLine.value=params.snowLine
    if (summitSnow && type.id !== 'fissure' && type.id !== 'maar') {
      const n = type.id === 'strato' ? 3 : 2
      const laharSize = laharDimensions(maxLen, widthBase, env.snow)
      const laharWidth = laharSize.width
      // Snowmelt can drain from any snow-covered flank, so search the whole
      // circumference instead of only the lake outlet. Keep the longest runs
      // that are far apart: mud follows its own valleys, and a lahar should
      // not end as a stub because one basin happened to be enclosed.
      const height=(x:number,z:number)=>terrain.renderedHeight(x,z)
      const snow=(x:number,z:number)=>terrain.snowReserve(x,z)
      const target = laharSize.length * 0.95
      // Prepare contact surges first, within the existing drainage budget.
      // The source follows the lava tip; water then finds its own downhill path.
      const contacts: {point:THREE.Vector3;trigger:number}[]=[]
      for(const flow of this.thermalRoutes){
        const i=lavaSnowContact(flow.points,flow.width,crater,snow)
        if(i<0) continue
        const point=flow.points[i]
        const trigger=flow.phase+(flow.finish-flow.phase)*i/(flow.points.length-1)
        contacts.push({point,trigger})
      }
      const sources:THREE.Vector3[]=[]
      for(const {point,trigger} of contacts.sort((a,b)=>a.trigger-b.trigger)){
        if(sources.length>=n-1) break
        if(sources.some(p=>p.distanceTo(point)<180)) continue
        const drainage=yield* laharRouteSteps(height,point,target,env.water ? env.seaLevel+1 : -Infinity)
        if(drainage.length<4) continue
        const pts=drainage.map(p=>new THREE.Vector3(p.x,p.y,p.z))
        const mesh=yield* this.ribbonSteps(pts,laharWidth*.76,rnd,this.lahar.material,0,false,false,
          {trigger,advanceSeconds})
        if(mesh){
          sources.push(point)
          this.lahars.push(mesh)
          this.group.add(mesh)
        }
      }
      const remaining=n-sources.length
      const routeFrom = function* (baseAngle: number) {
        const start=meltCatchment(baseAngle,crater,type.profile.radius,height,snow)
        if (!start) return []
        const drainage = yield* laharRouteSteps(height,start,target,env.water ? env.seaLevel + 1 : -Infinity)
        return drainage.map(p => new THREE.Vector3(p.x, p.y, p.z))
      }
      const candidates: { angle: number; reach: number; pts: THREE.Vector3[] }[] = []
      for (let k = 0; k < 8; k++) {
        const angle = k / 8 * Math.PI * 2
        const pts = yield* routeFrom(angle)
        if (pts.length < 4) continue
        const first = pts[0], last = pts[pts.length - 1]
        // A hot lava channel has already consumed its local snow supply.
        // Prefer another catchment even if the shared valley runs farther.
        const occupied=this.thermalRoutes.some(flow=>flow.points.some(p=>
          Math.hypot(p.x-first.x,p.z-first.z)<flow.width*.75+65))
        if(!occupied) candidates.push({ angle, reach: Math.hypot(last.x - first.x, last.z - first.z), pts })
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
        if (chosen.length >= remaining) break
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
        if (chosen.length >= remaining) break
        if (chosen.includes(c)) continue
        if (chosen.some(s => gap(c.angle, s) < 0.7)) continue
        if (chosen.some(s => endGap(c, s) < 1600)) continue
        chosen.push(c)
      }
      for (let i = 0; i < chosen.length; i++) {
        const pts = chosen[i].pts
        const feeders:THREE.Mesh[]=[]
        for(const side of [-1,1]){
          const path=meltTributary(pts[0],side,crater,height,snow)
          if(path.length<4) continue
          const channel=yield* this.ribbonSteps(path.map(p=>new THREE.Vector3(p.x,p.y,p.z)),
            12+rnd()*13,rnd,this.lahar.material,0,false,true)
          if(channel) feeders.push(channel)
        }
        const mesh = yield* this.ribbonSteps(
          pts,
          laharWidth * (0.7 + rnd() * 0.7),
          rnd,
          this.lahar.material,
          i * .65+(feeders.length ? 1.65 : 0),
        )
        if (mesh) {
          for(const feeder of feeders){
            feeder.geometry.attributes.aPhase.array.fill(mesh.geometry.attributes.aPhase.getX(0)-1.65)
            this.lahars.push(feeder)
            this.group.add(feeder)
          }
          this.lahars.push(mesh)
          this.group.add(mesh)
        } else for(const feeder of feeders) feeder.geometry.dispose()
      }
    }
  }

  private *addLaharDebris(pts: THREE.Vector3[], positions:Float32Array, columns:number,
    arrival:Float32Array, start:number, rnd: () => number) {
    const blocks:number[]=[], drift:number[]=[]
    const spray: number[] = []
    const along: number[] = []
    const seeds: number[] = []
    for (let i = 1; i < pts.length-1; i++) {
      if(i%32===0) yield
      const prev = pts[i - 1]
      const next = pts[Math.min(pts.length - 1, i + 1)]
      const dx = next.x - prev.x, dz = next.z - prev.z
      const len = Math.hypot(dx, dz) || 1
      // Use the bank-constrained cross sections, not the nominal channel
      // width: in a narrow gorge debris must not land up on the ridge.
      const load=smoothstep(0,12,i)
      for (let j = 0; j < Math.floor(11*load); j++) {
        const across=j<2 ? (j===0 ? .08 : .84)+rnd()*.08 : .14+rnd()*.72
        const col=across*(columns-1), ix=Math.floor(col)
        const k=(i*columns+ix)*3
        const t=rnd()
        const nextRow=k+columns*3
        const x=positions[k]*(1-t)+positions[nextRow]*t+
          ((positions[k+3]-positions[k])*(1-t)+(positions[nextRow+3]-positions[nextRow])*t)*(col-ix)
        const z=positions[k+2]*(1-t)+positions[nextRow+2]*t+
          ((positions[k+5]-positions[k+2])*(1-t)+(positions[nextRow+5]-positions[nextRow+2])*t)*(col-ix)
        const y=this.terrain!.renderedHeight(x,z)
        const edge=2*across-1
        const at=start+arrival[i]+(arrival[i+1]-arrival[i])*t+.18*edge*edge
        const step=(j<2 ? 2 : 6+rnd()*10)/len
        const rise=this.terrain!.renderedHeight(x+dx*step,z+dz*step)-y
        if(load>.65) {
          blocks.push(x,y,z,at)
          drift.push(dx*step,rise,dz*step,rnd())
        }
        if(j>=2 && j<=6 || (j<2 && rnd()<.6)) {
          spray.push(x,y+4.5*load,z)
          along.push(at)
          seeds.push(rnd())
        }
      }
    }
    const debris=laharDebris(blocks,drift,this.debrisMat)
    this.debris.push(debris)
    this.group.add(debris)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(spray, 3))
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
    const feedX=Math.cos(angle),feedZ=Math.sin(angle)
    let dirX = feedX
    let dirZ = feedZ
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
      // Retain some outlet momentum across the broad apron. Once on the
      // lower flank, local drainage takes over from the spreading sheet.
      const momentum=kind==='strato' ? 1-smoothstep(2.4,4.6,rlen/this.craterRadius) : 0
      dx = dx * 0.8 + (p.x / rlen) * outward + feedX*momentum + (rnd() - 0.5) * 0.32
      dz = dz * 0.8 + (p.z / rlen) * outward + feedZ*momentum + (rnd() - 0.5) * 0.32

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
    feeder = false,
    contact?:{trigger:number;advanceSeconds:number},
  ) {
    const n = pts.length
    if (n < 4) return null
    const total = pts.reduce((acc, p, i) => {
      if (i === 0) return acc
      return acc + p.distanceTo(pts[i - 1])
    }, 0)
    if (total < 30) return null

    const columns = Math.max(9, Math.min(25, Math.ceil(width / 18) | 1))
    const profile=material===this.lahar.material ? laharProfile(pts) : undefined
    if(profile && feeder) {
      const duration=profile.arrival[n-1]
      for(let i=0;i<n;i++) profile.arrival[i]*=1.65/duration
    }
    const positions = new Float32Array(n * columns * 3)
    const uvs = new Float32Array(n * columns * 2)
    const metric = new Float32Array(n * columns * 2)
    const phases = new Float32Array(n * columns)
    const runout = new Float32Array(n * columns)
    const scourRadius = new Float32Array(n)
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
      const roundedSource = connected || (profile && !feeder)
        ? 1 : Math.sqrt(Math.max(0, 1 - (1 - sourceDistance) ** 2))
      // The draped envelope includes room for breakouts at the advancing toe.
      const edgeNoise = fbm2(pts[i].x * 0.0045, pts[i].z * 0.0045, 3, 2.05, 0.5, 17)
      let halfL:number,halfR:number
      if (profile) {
        // Initially a slushy stream, not a valley-wide wall of debris.
        const entrained=contact ? .48+.52*smoothstep(0,720,acc) : .13+.87*smoothstep(0,1250,acc)
        const taper=feeder ? .48+.52*t : profile.spread[i]*(.65+.55*smoothstep(0,1,t))*entrained
        const wobble=feeder ? .93+.26*Math.sin(acc*.057+width)+.15*Math.cos(acc*.133)
          : 1+Math.sin(acc*.006+width*.02)*.12
        const half=width*taper*roundedSource*wobble*.5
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
        halfL=bank(half*(.68+edgeNoise*.7),1)
        halfR=bank(half*(.68+(1-edgeNoise)*.7),-1)
        scourRadius[i]=Math.max(50,(halfL+halfR)*.84)
      } else {
        const p=pts[i], probe=width*.48
        const left=this.terrain!.renderedHeight(p.x+px*probe,p.z+pz*probe)-p.y
        const right=this.terrain!.renderedHeight(p.x-px*probe,p.z-pz*probe)-p.y
        const banks=lavaBanks(width,(prev.y-next.y)/tl,t,total-acc,left,right,(edgeNoise-.5)*.64)
        halfL=banks.left*roundedSource
        halfR=banks.right*roundedSource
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
        uvs[v * 2 + 1] = profile ? profile.arrival[i] : t
        metric[v * 2] = -offset
        metric[v * 2 + 1] = feeder ? acc-total : acc
        phases[v] = phase
        // For lava, convert reveal progress into local channel widths.
        runout[v]=profile ? (feeder ? 1e4 : total-acc) : width/total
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
    geo.setAttribute('aShore', new THREE.BufferAttribute(runout, 1))
    geo.setIndex(indices)
    if (!profile) geo.computeVertexNormals()

    let surface: THREE.BufferGeometry
    try {
      surface = yield* drapeGeometrySteps(geo, (a, b, c, d) => this.terrain!.iterateSurfaceTriangles(a, b, c, d),
        profile ? .38 : 5, !profile)
    } finally {
      geo.dispose()
    }
    const mesh = new THREE.Mesh(surface, material)
    if(profile && !feeder) {
      // Start only once the draped geometry is ready, even if a long valley
      // took several animation frames to prepare.
      // Both the reveal and mud clock advance in simulation seconds. Account
      // for work already completed during preparation and a short mixing lag.
      const delay=contact ? Math.max(0,contact.trigger-Math.max(.05,this.reveal))*contact.advanceSeconds : phase
      const start=this.lahar.uniforms.uTime.value+delay+.3
      this.scour.push({points:pts,arrival:profile.arrival,radius:scourRadius,start,cursor:0})
      surface.attributes.aPhase.array.fill(start)
      this.lastArrival=Math.max(this.lastArrival,start+profile.arrival[n-1])
      if(this.forest) yield* this.forest.inundate(positions,columns,profile.arrival,start)
      yield* this.addLaharDebris(pts,positions,columns,profile.arrival,start,rnd)
    }
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    return mesh
  }

  setReveal(v: number) {
    this.reveal = clamp(v, 0, 1)
    this.main.uniforms.uReveal.value = this.reveal
    this.lakeMat.uniforms.uReveal.value = clamp(this.reveal * 5, 0, 1)
    for (const flow of this.thermalRoutes) {
      const local = clamp((this.reveal - flow.phase) / Math.max(.001, flow.finish - flow.phase), 0, 1)
      if (local <= 0) continue
      const last = Math.floor(local * (flow.points.length - 1))
      while (flow.cursor <= last) {
        const p = flow.points[flow.cursor++]
        if(this.terrain && this.heat>.25 && flow.cursor%2===0){
          const snow=this.terrain.snowReserve(p.x,p.z)
          const icy=snow>.14 && Math.hypot(p.x,p.z)>this.craterRadius*1.9
          const wet=this.scour.some(path=>{
            for(let i=path.cursor-1;i>=0;i--){
              if(this.lahar.uniforms.uTime.value-path.start-path.arrival[i]>7) break
              if(path.points[i].distanceTo(p)<path.radius[i]*.6+flow.width*.42) return true
            }
            return false
          })
          if(icy || wet) this.contactSteam.burst(p.x,p.y+8,p.z)
        }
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

  setDaylight(value: number, sun?: THREE.DirectionalLight, direction?:THREE.Vector3) {
    if (sun && direction) {
      this.lahar.uniforms.uSun.value.copy(direction)
      this.lahar.uniforms.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity/3.6)
    }
    this.daylightUniform.value = value
    this.main.uniforms.uDaylight.value = value
    this.lakeMat.uniforms.uDaylight.value = value
    this.contactSteam.setDaylight(value)
  }

  setSmokeLighting(lighting: SmokeLighting) {
    this.contactSteam.setLighting(lighting)
  }

  update(time: number, pointScale = 1200) {
    // Integrate mobility instead of scaling absolute time, so the crust
    // slows to a stop without reversing as the melt loses heat.
    const dt=Math.max(0,time-(this.lastUpdate??time))
    this.lastUpdate=time
    this.main.uniforms.uTime.value+=dt*smoothstep(.28,.86,this.heat)
    this.lakeMat.uniforms.uTime.value=this.main.uniforms.uTime.value
    // Allow snowmelt to mix with ash before the first surge is released.
    if (this.built && this.reveal>.05) this.laharStart ??= time
    this.lahar.uniforms.uTime.value=this.laharStart===undefined ? 0 : time-this.laharStart
    for(const path of this.scour) {
      while(path.cursor<path.points.length &&
        this.lahar.uniforms.uTime.value>=path.start+path.arrival[path.cursor]){
        const i=path.cursor++,p=path.points[i]
        if(this.heat>.25 && this.thermalRoutes.some(flow=>{
          for(let j=0;j<flow.cursor;j++){
            if(flow.points[j].distanceTo(p)<flow.width*.48) return true
          }
          return false
        })) this.contactSteam.burst(p.x,p.y+8,p.z)
        if(p.y>this.lahar.uniforms.uSnowLine.value-480)
          this.terrain?.meltSnowAlongLava(p.x,p.z,path.radius[i])
      }
    }
    this.forest?.setMudTime(this.lahar.uniforms.uTime.value)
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
    this.laharStart=undefined
    this.lastUpdate=undefined
    this.main.uniforms.uTime.value=this.lakeMat.uniforms.uTime.value=0
    this.scour=[]
    this.forest?.clearMud()
    this.lahar.uniforms.uTime.value=this.lastArrival=0
    for(const mesh of this.debris) {
      this.group.remove(mesh)
      mesh.geometry.dispose()
    }
    this.debris=[]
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
    this.debrisMat.dispose()
    this.sprayMaterial.dispose()
    this.contactSteam.dispose()
    this.scene.remove(this.group)
    this.light.dispose()
    for (const light of this.flowLights) light.dispose()
  }
}
