/**
 * Terrain mathematics shared by the renderer, the CPU height sampler,
 * the lava-path router and the UI silhouette drawings.
 */
import { fbm2, ridged2, smoothstep, warpedFbm2, clamp } from '../lib/noise'
import type { EnvironmentDef, Params, VolcanoType } from './data'
import { coastalDemHeight, demDetail, demHeightClamped, demSpan, prepareDemDetail, valleyHeight } from './dem'
import { craterSurveyLoaded, surveyedCraterHeight } from './craterSurvey'
import { craterRotation } from './craterOrientation'
import { depositionFraction } from './formation'
import { calderaRadius, calderaVentDepth } from './calderaSequence'
import { fissureHeight } from './fissure'
import { submarineVent } from './submarine'

/**
 * The map runs to the horizon and beyond. The outermost rings are dropped
 * into a skirt so the disc rim can never be seen as a cut edge, and the far
 * ranges sit in front of it.
 */
export const WORLD_RADIUS = 44000

export { fissureTrace } from './fissure'

/* ------------------------------------------------------------------ */
/* Large-scale site terrain                                            */
/* ------------------------------------------------------------------ */

/**
 * The procedural landform. Real DEMs are blended on top of this in
 * `baseHeight`; keeping the two separate lets the DEM hand over to procedural
 * ranges beyond the sampled window without a seam.
 */
export function proceduralBase(env: EnvironmentDef, x: number, z: number, rv: number) {
  const r = Math.hypot(x, z)
  const nx = x * 0.00017
  const nz = z * 0.00017
  const broad = fbm2(nx, nz, 6, 2.02, 0.5, 11)
  const warp = warpedFbm2(nx * 1.35, nz * 1.35, 23)
  const ridge = ridged2(nx * 0.85, nz * 0.85, 7, 2.06, 0.5, 37)
  const ridge2 = ridged2(nx * 0.42, nz * 0.42, 5, 2.1, 0.52, 47)

  // No apron. The cone is allowed to sit on real ground, with real gullies
  // running under its skirt. Only the very largest ranges are damped near
  // the vent, because a volcano forming in a 3 km trench is invisible; the
  // metre-scale relief still passes straight through the footprint.
  const nearVent = 1 - smoothstep(rv * 1.1, Math.min(rv * 3.4, 16000), r)
  const md = 1 - nearVent * 0.55

  let raw = env.platform

  switch (env.id) {
    case 'ocean': {
      const shelf = smoothstep(14000, 3200, r)
      raw = -1050 + broad * 900 * md + ridge * 330 * md - shelf * 160
      // A small island arc on the horizon: the Pacific is never empty.
      const island = (ox: number, oz: number, rad: number, h: number) => {
        const d = Math.hypot(x - ox, z - oz)
        return d < rad ? Math.pow(1 - d / rad, 1.8) * h : 0
      }
      raw += island(15800, -11200, 5400, 1900)
      raw += island(-20400, 12600, 7200, 1400)
      raw += island(9600, 18400, 3900, 950)
      break
    }
    case 'mountain': {
      raw =
        480 +
        ridge * 2950 * md +
        ridge2 * 900 * md +
        warp * 640 * md +
        broad * 300
      break
    }
    case 'fault': {
      const ridgeBand = smoothstep(5000, 17000, r)
      // principal displacement scarp
      const scarp = smoothstep(-260, 140, x) * 210 * md
      const splinter = Math.exp(-Math.pow((x - 2600 + Math.sin(z * 0.00022) * 900) / 1500, 2))
      raw =
        700 +
        broad * 380 +
        ridge * 1450 * ridgeBand +
        ridge2 * 520 * md +
        scarp -
        splinter * 230 +
        warp * 240
      break
    }
    case 'rift': {
      const d = Math.abs(x - 2400 + Math.sin(z * 0.00016) * 1100)
      const graben = Math.exp(-Math.pow(d / 1900, 2)) * 460
      const shoulder = Math.exp(-Math.pow((d - 3400) / 1900, 2)) * 300
      const fissures = Math.abs(Math.sin(z * 0.0011)) * 0.5
      raw =
        980 +
        broad * 240 +
        shoulder -
        graben +
        ridge * 300 +
        ridge2 * 160 +
        fissures * 50
      break
    }
    case 'coast': {
      const shore = smoothstep(-4200, 9000, x)
      raw = -380 + shore * 470 + broad * 230 + ridge * 140 + ridge2 * 90
      break
    }
    case 'glacier': {
      raw =
        1180 + ridge * 2100 * md + ridge2 * 700 * md + warp * 420 + broad * 200
      break
    }
    case 'basin': {
      const ring = Math.exp(-Math.pow((r - 12500) / 2000, 2)) * 320
      raw = 1460 + broad * 110 + ridge * 430 + ridge2 * 180 + ring
      break
    }
  }

  // Mid and fine scale relief: spurs, gullies and debris fans. Ridged noise
  // keeps the crests sharp instead of rolling the ranges into soft clay.
  const spur = ridged2(x * 0.0013, z * 0.0013, 4, 2.08, 0.5, 53)
  const fine = ridged2(x * 0.0036, z * 0.0036, 4, 2.12, 0.5, 59)
  const micro = ridged2(x * 0.0085, z * 0.0085, 3, 2.1, 0.5, 67)
  // Erosion channels: broad, shallow troughs cut between the spurs. Without
  // them every slope is a uniform noise field rather than a drained surface.
  const channel = ridged2(x * 0.00052, z * 0.00052, 4, 2.1, 0.5, 83)
  const relief =
    (spur - 0.42) * 300 +
    (fine - 0.44) * 125 +
    (micro - 0.46) * 32 -
    smoothstep(0.55, 0.95, channel) * 80

  // Distant ranges. These close the horizon and hide the disc rim behind
  // kilometres of haze instead of ending the world in a straight line.
  const farT = smoothstep(17000, 44000, r)
  const farScale =
    env.id === 'ocean'
      ? 0.16
      : env.id === 'coast'
        ? 0.55
        : env.id === 'rift'
          ? 0.75
          : env.id === 'basin'
            ? 0.85
            : 1.25
  const farRange =
    (ridged2(x * 0.000062, z * 0.000062, 6, 2.05, 0.5, 91) - 0.34) *
    2600 *
    farScale *
    farT

  // The vent sits in a broad valley, not on a knife-edge summit: a volcano
  // needs somewhere to stand, and a valley floor gives the camera a line of
  // sight. This is a real landform with the full noise field running through
  // it, not the machined flat disc it replaces.
  const basinDepth =
    env.id === 'mountain'
      ? 1150
      : env.id === 'glacier'
        ? 850
        : env.id === 'fault'
          ? 700
          : env.id === 'rift'
            ? 380
            : env.id === 'basin'
              ? 320
              : env.id === 'coast'
                ? 260
                : 0
  const bowl =
    smoothstep(rv * 3.6, rv * 1.0, r) * basinDepth * (0.82 + 0.18 * broad)

  return raw + relief + farRange - bowl
}

/* ------------------------------------------------------------------ */
/* Real terrain blend                                                  */
/* ------------------------------------------------------------------ */

/**
 * Procedural height sampled around the rim of the DEM window. Cached per
 * environment: the blend only needs a smooth directional reference so the
 * real ground can hand over to procedural ranges without a step.
 */
const edgeLut = new Map<string, Float32Array>()

function edgeProcAt(env: EnvironmentDef, rv: number, x: number, z: number, outer: number) {
  const key = `${env.id}:${Math.round(rv)}:${Math.round(outer)}`
  let lut = edgeLut.get(key)
  if (!lut) {
    const n = 128
    lut = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      lut[i] = proceduralBase(env, Math.cos(a) * outer, Math.sin(a) * outer, rv)
    }
    edgeLut.set(key, lut)
  }
  const n = lut.length
  let f = (Math.atan2(z, x) / (Math.PI * 2)) * n
  f = ((f % n) + n) % n
  const i0 = Math.floor(f)
  const i1 = (i0 + 1) % n
  return lut[i0] + (lut[i1] - lut[i0]) * (f - i0)
}

/**
 * Site ground. When a real DEM is registered for this environment it is used
 * across the near field and blended into the procedural ranges over the last
 * fifth of the window. The blend is expressed as an anomaly so it is
 * continuous even when the two datasets disagree on absolute elevation.
 */
export function baseHeight(env: EnvironmentDef, x: number, z: number, rv: number) {
  if(env.id==='columbia'){
    const regional=demHeightClamped(env.id,x,z)
    if(regional!==null){
      // Never stretch the final DEM row into long parallel ridges.
      // Only the northern half of the wider tile extends the survey.
      const north=1-smoothstep(-6000,0,z)
      const edge=smoothstep(24000+8100*north,27950+7000*north,Math.max(Math.abs(x),Math.abs(z)))
      if(!edge)return regional
      const hills=fbm2(x*.00043,z*.00043,4,2,.48,37)
      const land=smoothstep(-15500,-13000,x+z*.07+hills*900)
      return regional*(1-edge)+edge*(-300+land*(610+280*hills))
    }
  }
  const proc = proceduralBase(env, x, z, rv)
  const span = demSpan(env.id)
  if (!span) return proc
  if (x!==0 || z!==0) prepareDemDetail(env.id)
  let dem = env.id==='rift' ? valleyHeight(x,z)
    : env.water ? coastalDemHeight(env.id, x, z, env.seaLevel) : demHeightClamped(env.id, x, z)
  if (dem === null) return proc
  const outer = span * 0.5
  const r = Math.hypot(x, z)
  // Real DEMs are sampled at ~45 m; the mesh is finer than that near the
  // vent, so a little high-frequency roughness keeps the ground from reading
  // as a smooth clay model. It fades out where the mesh can no longer
  // resolve it. Survey-derived unsharp layers restore the actual ridgelines
  // and gullies instead of adding isotropic lumpiness.
  // Do not reintroduce the original raster's coastal cliff with unsharp
  // layers after reconstructing its smooth land/sea transition.
  const coastDetail = env.water ? smoothstep(12, 130, Math.abs(dem - env.seaLevel)) : 1
  const sharp = demDetail(env.id, x, z)
  if (sharp && env.id==='rift') {
    // Small transverse gullies dissect the escarpments, fading on terraces.
    const scarp=smoothstep(4,32,Math.abs(sharp.broad))*(1-smoothstep(4300,9200,r))
    if (scarp>0) {
      const fold=fbm2(x*.002,z*.002,3,2,.5,81)
      const spur=ridged2(x*.0022,z*.006+fold*.87,3,2.1,.49,83)
      // Differential erosion leaves resistant benches between softer beds.
      const bed=(dem+fold*13)*Math.PI/16
      dem+=scarp*((spur-.45)*32+Math.sin(bed)*3.4+Math.sin(bed*2)*.75)
    }
    dem+=sharp.broad*.32*(1-smoothstep(15000,33000,r))
  } else if (sharp) {
    dem += (sharp.fine * 0.35 * (1 - smoothstep(2500, 12000, r)) +
      sharp.broad * 0.50 * (1 - smoothstep(15000, 33000, r))) * coastDetail
  }
  const rough =
    (fbm2(x * 0.0032, z * 0.0032, 3, 2.08, 0.5, 101) - 0.5) * 18 +
    (fbm2(x * 0.011, z * 0.011, 2, 2.1, 0.5, 103) - 0.5) * 5
  const roughT = (1 - smoothstep(6000, 18000, r)) * (.12 + .88 * coastDetail)
  if (r <= outer * 0.8) {
    const height = dem + rough * roughT
    return height
  }
  const t = smoothstep(outer * 0.8, outer, r)
  const height = dem + rough * roughT * (1 - t) + (proc - edgeProcAt(env, rv, x, z, outer)) * t
  return height
}

/* ------------------------------------------------------------------ */
/* Formation                                                           */
/* ------------------------------------------------------------------ */

/**
 * The shape of the edifice part-way through construction.
 *
 * Volcanoes are not extruded; they are built by a sequence of processes that
 * differ by type. A shield spreads outward as flows stack up, a caldera grows
 * a cone and then loses it to collapse, a maar swells and is then excavated
 * by steam, a fissure tears open before its ramparts rise. This returns the
 * height above the local base at normalised formation progress `p`.
 */
export function formationHeight(
  type: VolcanoType,
  params: Params,
  x: number,
  z: number,
  p: number,
  mouthRotation = 0,
  depositedFinal?: number,
  site?: string,
) {
  const final = depositedFinal ?? volcanoHeight(type, params, x, z, 1, mouthRotation,site)
  if (p <= 0) return 0
  if (p >= 0.999) return final
  const g = clamp(p, 0, 1)
  const H = type.profile.height
  const Rv = type.profile.radius
  const crater = type.profile.crater
  const r = Math.hypot(x, z)
  const u = r / Rv
  const depositionalAngle = Math.atan2(z, x)

  let h = 0

  switch (type.id) {
    case 'strato': {
      // Tephra and lava build the cone in pulses. It starts as a low ragged
      // mound with an open, glowing vent, then steepens as the summit grows.
      // Three overlapping eruptive episodes deposit material from the vent
      // outward. The local delay gives each pulse a moving depositional front
      // instead of scaling the entire final cone uniformly.
      const delay = Math.min(u, 1) * 0.04
      const grow = depositionFraction(type.id, g, delay, depositionalAngle)
      h = final * grow
      const open = smoothstep(0, 0.14, g) * (1 - smoothstep(0.12, 0.78, g))
      h -= H * 0.15 * open * Math.exp(-Math.pow(r / (crater * 1.15), 2))
      break
    }
    case 'shield': {
      // Runny basalt: a small dome first, then the shield widens as flows
      // stack outward. The summit pit appears once the lake drains back.
      const deposited = depositionFraction(type.id, g, 0, depositionalAngle)
      const rs = 0.12 + 0.88 * Math.sqrt(deposited)
      const d = r / (Rv * rs)
      if (d > 1.4) {
        h = 0
      } else {
        const core = Math.pow(Math.max(0, 1 - d), 0.92)
        h = H * core * (0.28 + 0.72 * deposited) * smoothstep(0, 0.12, deposited)
        h -=
          H *
          0.17 *
          Math.exp(-Math.pow(r / (crater * 1.05), 2)) *
          smoothstep(0.18, 0.7, g)
      }
      break
    }
    case 'caldera': {
      // A broad silicic cone grows, then the roof fails and the whole summit
      // drops into the growing depression.
      const collapseR=calderaRadius(crater,x,z)
      const rise = smoothstep(.06, .42, g)
      const pre =
        H * 0.85 * Math.pow(Math.max(0, 1 - u), 1.55) * rise +
        H * 0.26 * Math.exp(-Math.pow((collapseR - crater * 1.2) / (crater * 0.32), 2)) * rise
      const collapse = smoothstep(0.59, 0.86, g)
      const resurgence = H*.38*Math.exp(-Math.pow(r/(crater*.34),2))
      const perforatedRoof = pre - calderaVentDepth(crater,x,z,g)
      h = perforatedRoof * (1 - collapse) + (final-resurgence) * collapse +
        resurgence*smoothstep(.90,.99,g)
      // Ring fractures open around the collapsing block before it drops.
      h +=
        H *
        0.09 *
        Math.exp(-Math.pow((collapseR - crater * 1.45) / (crater * 0.26), 2)) *
        smoothstep(0.1, 0.34, g) *
        (1 - collapse)
      break
    }
    case 'cinder': {
      // Scoria builds fast and asymmetrically, one bomb at a time.
      const grow = depositionFraction(type.id, g, Math.min(u, 1) * .025, depositionalAngle)
      const asym = 0.82 + 0.18 * Math.sin(Math.atan2(z, x) * 2 + 1.3)
      h = final * grow * asym
      h +=
        H *
        0.16 *
        Math.exp(-Math.pow(r / (Rv * 0.3), 2)) *
        smoothstep(0.02, 0.35, g) *
        (1 - grow)
      break
    }
    case 'fissure': {
      h = fissureHeight(x,z,g,site)
      break
    }
    case 'dome': {
      // Viscous lava piles up quickly over the vent, then the spine extrudes
      // and the talus apron grows around it.
      const delay=Math.min(u,1)*.06
      const mean=depositionFraction(type.id,g,delay)
      const pulse=depositionFraction(type.id,g,delay,depositionalAngle)
      const grow=mean+(pulse-mean)*.62*smoothstep(.02,.32,u)
      const front=.18+.98*Math.sqrt(grow)
      h = final * grow * (1-smoothstep(front,front+.21,u))
      break
    }
    case 'submarine': {
      // Most of the edifice is built underwater; only late in the sequence
      // does the summit break the surface.
      const delay=Math.min(u,1)*.025
      const mean=depositionFraction(type.id,g,delay)
      const pulse=depositionFraction(type.id,g,delay,depositionalAngle)
      const vent=submarineVent(x,z)
      h = (final+vent)*Math.pow(mean+(pulse-mean)*smoothstep(.025,.27,u),1.25)
        -vent*smoothstep(.012,.094,g)
      break
    }
    case 'maar': {
      // Ground swells, then the water-magma blast excavates the crater and
      // throws up a tuff ring.
      const mound = H * 0.04 * smoothstep(0, .16, g) * Math.exp(-Math.pow(r / (Rv * .8), 2))
      const excavation = depositionFraction(type.id, g)
      const fallout = depositionFraction(type.id, g, .025)
      h = mound * (1 - excavation) + final * (final < 0 ? excavation : fallout)
      break
    }
  }

  // Land the animation exactly on the surveyed shape.
  return h * (1 - smoothstep(0.9, 1, g)) + final * smoothstep(0.9, 1, g)
}

/* ------------------------------------------------------------------ */
/* Edifice profiles                                                    */
/* ------------------------------------------------------------------ */

function detailNoise(x: number, z: number, scale: number, seed: number) {
  return fbm2(x * scale, z * scale, 4, 2.05, 0.5, seed) * 2 - 1
}

export function volcanoHeight(
  type: VolcanoType,
  params: Params,
  x: number,
  z: number,
  detail = 1,
  mouthRotation = 0,
  site?: string,
): number {
  const prof = type.profile
  const H = prof.height
  const Rv = prof.radius
  const th = Math.atan2(z, x)
  const r = Math.hypot(x, z)
  const u = r / Rv

  if (type.id === 'fissure') return fissureHeight(x,z,1,site)

  const edge = 1.35
  if (u > edge) return 0

  // Common radial erosion / barranca pattern. Warping the angle and varying
  // the depth with noise keeps the gullies from looking combed.
  const angWarp = (fbm2(x * 0.00042, z * 0.00042, 3, 2.03, 0.5, 113) - 0.5) * 1.5
  const thw = th + angWarp
  const depthVar = fbm2(x * 0.00075, z * 0.00075, 3, 2.05, 0.5, 117)
  const lobes =
    0.5 +
    0.5 * Math.sin(thw * 23 + fbm2(Math.cos(thw) * 3, Math.sin(thw) * 3, 3, 2, 0.5, 9) * 16)
  const lobes2 =
    0.5 +
    0.5 * Math.sin(thw * 9 - fbm2(Math.cos(thw) * 1.7, Math.sin(thw) * 1.7, 3, 2, 0.5, 29) * 11)
  const gully =
    1 -
    (0.03 + 0.05 * depthVar) *
      smoothstep(Math.max(0.04, prof.crater * 1.6 / Rv), 0.65, u) *
      (0.6 * Math.pow(lobes, 2.4) + 0.4 * Math.pow(lobes2, 1.8))

  let h = 0

  switch (type.id) {
    case 'strato': {
      const cos = Math.cos(mouthRotation), sin = Math.sin(mouthRotation)
      const mouthX = x * cos + z * sin, mouthZ = -x * sin + z * cos
      const mouthAngle = th - mouthRotation
      const core = Math.pow(Math.max(0, 1 - u), 1.82)
      const masses = 0.87 + 0.13 * fbm2(x / Rv * 2.4 + 8, z / Rv * 2.4 + 3, 3, 2.02, 0.5, 17)
      // Radial buttresses: sharp erosion ridges running down the flanks.
      // Without them the cone reads as a smooth pile of sand.
      const buttress = ridged2(thw * 2.4, u * 2.6, 4, 2.12, 0.5, 41)
      const flank = smoothstep(0.16, 0.34, u) * smoothstep(1.25, 0.85, u)
      h = H * core * masses * gully * (1 + (buttress - 0.5) * 0.15 * flank)
      // parasitic flank cone
      const px = Math.cos(2.1) * Rv * 0.52
      const pz = Math.sin(2.1) * Rv * 0.52
      const pd = Math.hypot(x - px, z - pz)
      h += H * 0.11 * Math.exp(-Math.pow(pd / (Rv * 0.11), 2))
      // Evaluate the same cone at the nominal rim radius. The surveyed crater
      // is scaled into this, so the two surfaces meet without a step.
      const rimCone = h * Math.pow(
        (1 - prof.crater / Rv) / Math.max(1e-4, 1 - clamp(u, 0, 0.98)),
        1.82,
      )
      // Two notches on the lip, one dominant, so the lowest spillway is a real
      // gap in the rim rather than the whole rim being lowered uniformly. The
      // dominant notch faces north, matching the breached wall of the surveyed
      // crater, so the measured horseshoe continues down the outer flank.
      const breach = Math.min(
        1,
        Math.pow(Math.max(0, Math.cos(mouthAngle + Math.PI / 2)), 4) +
          Math.pow(Math.max(0, Math.cos(mouthAngle - 4.2)), 8) * 0.55,
      )
      const measured = surveyedCraterHeight(type, mouthX, mouthZ, h, rimCone)
      if (measured !== null) {
        // Do not cut an extra analytic notch/terrace into the measured breach.
        h = measured
        break
      }
      // The measured apron has already joined the cone. Applying the fallback
      // notch outside it creates a circular step at the survey boundary.
      if (craterSurveyLoaded()) break

      // Summit crater. A radially symmetric Gaussian subtraction reads as a
      // smooth funnel with pursed lips: the rim curls inward and the floor is
      // a point. A real summit crater is a wide bowl with a flat floor, an
      // irregular rim, and one or two low breaches where lava can leave.
      const cr = prof.crater
      const rimNoise =
        (fbm2(Math.cos(mouthAngle) * 1.3 + 2.1, Math.sin(mouthAngle) * 1.3 + 7.7, 2, 2.0, 0.5, 151) - 0.5) * 2
      const rimR = cr * (1.05 + rimNoise * 0.09)
      const q = r / rimR
      // Flat floor out to ~45% of the rim radius, then a steep inner wall.
      const wall = clamp((q - 0.4) / (0.6 + rimNoise * 0.05), 0, 1)
      const bowl = 1 - Math.pow(wall, 1.15)
      const floor = H * (0.55 + 0.012 * detailNoise(mouthX, mouthZ, 0.004, 157))
      h = h * (1 - bowl) + floor * bowl
      h -= H * 0.06 * breach * smoothstep(0.5, 0.9, q) *
        (1 - smoothstep(1.1, 2.4, q))
      break
    }
    case 'shield': {
      const core = Math.pow(Math.max(0, 1 - u), 0.92)
      h = H * core * (0.96 + 0.04 * Math.sin(th * 9 + 1.7))
      // tumuli and flow lobes
      h += H * 0.035 * Math.sin(th * 17 + 2.2) * smoothstep(0.25, 0.9, u)
      h += H * 0.05 * fbm2(x * 0.0013, z * 0.0013, 3, 2, 0.5, 5) * smoothstep(0.1, 0.9, u)
      // summit pit
      h -= H * 0.17 * Math.exp(-Math.pow(r / (prof.crater * 1.05), 2))
      break
    }
    case 'caldera': {
      const collapseR=calderaRadius(prof.crater,x,z)
      const rimR = prof.crater * 1.18
      const floor = -H * 1.12 * smoothstep(prof.crater * 1.6, prof.crater * 0.55, collapseR)
      const rimHeight=1+.16*Math.sin(th*3+.6)+.10*Math.cos(th*5-1.1)
      const rim = H * 0.46 * rimHeight *
        Math.exp(-Math.pow((collapseR - rimR) / (prof.crater * 0.2), 2))
      const resurgent = H * 0.38 * Math.exp(-Math.pow(r / (prof.crater * 0.34), 2))
      const outer = H * 0.22 * Math.pow(Math.max(0, 1 - u), 1.4)
      h = floor + rim + resurgent + outer - calderaVentDepth(prof.crater,x,z)
      // Broad low relief on the floor, without an angular singularity at the
      // origin (sin(theta) there used to generate radial terrain splinters).
      h += H*.018*(fbm2(x*.0012,z*.0012,3,2,.5,137)-.5)*
        smoothstep(prof.crater*2,prof.crater*.4,collapseR)
      break
    }
    case 'cinder': {
      const core = Math.pow(Math.max(0, 1 - u), 1.42)
      h = H * core * gully
      // ejecta blanket
      h += H * 0.06 * smoothstep(1.6, 0.75, u) * (0.5 + 0.5 * fbm2(x * 0.004, z * 0.004, 3, 2, 0.5, 31))
      h -= H * 0.62 * Math.exp(-Math.pow(r / (prof.crater * 0.78), 2))
      break
    }
    case 'dome': {
      // Overlapping coulees: a blunt fractured crown above steep extrusion
      // fronts, buried at their feet by fans of loose block talus.
      const a=(.8*x+.6*z)/Rv + .065*(depthVar-.5)
      const b=(.8*z-.6*x)/Rv + .062*(angWarp)
      const blocks=ridged2(a*6,b*8,4,2.14,.56,161)-.5
      const lobe=(dx:number,dz:number,w:number,l:number,top:number)=>{
        const d=Math.hypot((a-dx)/w,(b-dz)/l)+blocks*.07
        return top*(1-.23*Math.min(1,d*d))*(1-smoothstep(.62,1.17,d))
      }
      const crown=Math.max(lobe(-.07,.02,.57,.44,.91),lobe(.29,-.16,.45,.31,.71),
        lobe(.04,.32,.34,.36,.64),lobe(-.42,-.13,.37,.29,.57))
      const toe=1.13+.12*(depthVar-.5)+.09*Math.sin(3*thw)*smoothstep(.1,.55,u)
      const apron=Math.max(0,toe-u)*.86*gully
      const spine=.14*Math.exp(-(((a+.04)/.18)**4+((b-.03)/.068)**2))
      h=H*(Math.max(crown+spine,Math.min(.76,apron)) +
        (.075*blocks+.032*Math.sin(40*a+9*b+16*b*b+angWarp*4))*smoothstep(.8,.35,u))
      break
    }
    case 'submarine': {
      const core = Math.pow(Math.max(0, 1 - u), 1.05)
      h = H * core
      h -= submarineVent(x,z)
      h += H * 0.045 * fbm2(x * 0.0016, z * 0.0016, 3, 2, 0.5, 71) * core
      break
    }
    case 'maar': {
      const rimR = prof.crater * 1.02
      const rim = H * 1.05 * Math.exp(-Math.pow((r - rimR) / (prof.crater * 0.3), 2))
      const crater = -H * 2.1 * Math.exp(-Math.pow(r / (prof.crater * 0.82), 4))
      const ejecta = H * 0.16 * smoothstep(2.4, 0.95, u)
      h = rim + crater + ejecta
      h += H * 0.05 * detailNoise(x, z, 0.002, 43) * smoothstep(2.2, 0.4, u)
      break
    }
  }

  if (detail) {
    const summitDetail = type.id === 'strato' ? smoothstep(prof.crater * 1.1, prof.crater * 2.3, r) : 1
    const beforeDetail = h
    h += H * 0.014 * detailNoise(x, z, 0.0022, 101) * smoothstep(1.25, 0.15, u)
    h += H * 0.006 * detailNoise(x, z, 0.006, 7) * smoothstep(1.25, 0.2, u)
    // mid-scale ribs and benches so the flanks break up into rock, not clay
    h += H * 0.016 * detailNoise(x, z, 0.0029, 131) * smoothstep(1.2, 0.12, u)
    h += H * 0.007 * detailNoise(x, z, 0.0072, 137) * smoothstep(1.15, 0.1, u)
    h = beforeDetail + (h - beforeDetail) * summitDetail * (type.id === 'strato' ? 0.5 : 1)
  }

  return h
}

export function terrainHeight(
  env: EnvironmentDef,
  type: VolcanoType,
  params: Params,
  x: number,
  z: number,
) {
  const rv = type.profile.radius
  return baseHeight(env, x, z, rv) + volcanoHeight(type, params, x, z, 1, craterRotation(env, type),env.id) +
    summitGroundCorrection(env, type, x, z)
}

/** The crater excavates existing terrain too; regional gullies must not flute its inner walls. */
export function summitGroundCorrection(env: EnvironmentDef, type: VolcanoType, x: number, z: number) {
  if (type.id==='submarine' && Math.hypot(x,z)<560) {
    return (baseHeight(env,0,0,type.profile.radius)-baseHeight(env,x,z,type.profile.radius))*
      .86*(1-smoothstep(130,560,Math.hypot(x,z)))
  }
  if (type.id==='dome') {
    // Viscous lobes fill pre-existing gullies rather than inheriting every
    // ridge of the substrate. Retain the regional tilt on the outer talus.
    const r=type.profile.radius
    const fill=.82*(1-smoothstep(.24,.89,Math.hypot(x,z)/r))
    if (!fill) return 0
    return (baseHeight(env,0,0,r)-baseHeight(env,x,z,r))*fill
  }
  if (type.id !== 'strato') return 0
  const weight = 1 - smoothstep(type.profile.crater * 1.1, type.profile.crater * 2.2, Math.hypot(x, z))
  if (!weight) return 0
  return (baseHeight(env, 0, 0, type.profile.radius) -
    baseHeight(env, x, z, type.profile.radius)) * weight
}

/** Snow line used by both the surface shader and snowmelt hazards. */
export function effectiveSnowLine(_env: EnvironmentDef, params: Params) {
  return params.snowLine
}

export function hasSummitSnow(env: EnvironmentDef, type: VolcanoType, params: Params) {
  return env.snow > 0.3 &&
    baseHeight(env, 0, 0, type.profile.radius) + type.profile.height > effectiveSnowLine(env, params) - 380
}

/* ------------------------------------------------------------------ */
/* UI silhouette                                                       */
/* ------------------------------------------------------------------ */

export function silhouette(type: VolcanoType, params: Params, samples = 46) {
  const pts: { x: number; y: number }[] = []
  const R = type.profile.radius * 1.28
  const max = type.profile.height * 1.12
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const x = R * (1 - t) // from right edge to summit
    const h = Math.max(0, volcanoHeight(type, params, x, 0, 0))
    // Walk the right half from the toe to the summit; the mirror pass then
    // completes the left half. (Plotting the full width here would fold the
    // outline into a bow-tie.)
    pts.push({ x: 0.94 - t * 0.44, y: 0.9 - (h / max) * 0.8 })
  }
  // mirror back down
  for (let i = samples; i >= 0; i--) {
    pts.push({ x: 1 - pts[i].x, y: pts[i].y })
  }
  return pts
}

export function silhouettePath(type: VolcanoType, params: Params) {
  const pts = silhouette(type, params)
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' ') + ' Z'
}
