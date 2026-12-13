import { clamp, smoothstep } from '../lib/noise'

const TURN = .38
const COS = Math.cos(TURN), SIN = Math.sin(TURN)
const AXIS_X = 1.22, AXIS_Z = .83

function outlineLobes(angle: number) {
  return 1+.10*Math.sin(angle*3+.7)+.06*Math.sin(angle*5-1.1)+.035*Math.cos(angle*7+.3)
}

/** Shared offset, elongated, lobate ring-fault footprint (metres). */
export function calderaRadius(crater: number, x: number, z: number) {
  const dx=x+crater*.12, dz=z-crater*.08
  const a=(COS*dx+SIN*dz)/AXIS_X, b=(-SIN*dx+COS*dz)/AXIS_Z
  return Math.hypot(a,b)/outlineLobes(Math.atan2(b,a))
}

/** Inverse footprint for vent/dust sites, so they track the actual ring. */
export function calderaBoundaryPoint(crater: number, angle: number, fraction=1) {
  const r=crater*fraction*outlineLobes(angle)
  const a=Math.cos(angle)*r*AXIS_X,b=Math.sin(angle)*r*AXIS_Z
  return {x:COS*a-SIN*b-crater*.12,z:SIN*a+COS*b+crater*.08}
}

export function calderaClearing(crater: number, x: number, z: number, progress: number) {
  return (1-smoothstep(1.30,1.58,calderaRadius(crater,x,z)/crater))*
    smoothstep(.43,.59,progress)
}

/** Same footprint for per-pixel ground cover as CPU tree-root habitat. */
export const CALDERA_COVER_GLSL = /* glsl */ `
  float calderaRadiusAt(vec2 p,float crater) {
    vec2 d=p+crater*vec2(.12,-.08);
    vec2 v=vec2(${COS.toFixed(12)}*d.x+${SIN.toFixed(12)}*d.y,
      -${SIN.toFixed(12)}*d.x+${COS.toFixed(12)}*d.y)/vec2(1.22,.83);
    float angle=length(v)>1e-5 ? atan(v.y,v.x) : 0.0;
    float lobes=1.0+.10*sin(angle*3.0+.7)+.06*sin(angle*5.0-1.1)+.035*cos(angle*7.0+.3);
    return length(v)/lobes;
  }
  float calderaCoverClearing(vec2 p,float crater,float progress) {
    if(crater<1.0)return 0.0;
    return (1.0-smoothstep(1.30,1.58,calderaRadiusAt(p,crater)/crater))*
      smoothstep(.43,.59,progress);
  }
`

/**
 * Illustrative silicic sequence, not a basaltic lava-lake collapse.
 * USGS: Yellowstone's typical eruption sequence and Mazama's two-phase
 * climactic eruption (central column, ring vents, subsidence, ignimbrite).
 */
export function calderaEruption(progress: number) {
  const p = clamp(progress,0,1)
  return {
    withdrawal: smoothstep(.02,.22,p),
    ringVents: smoothstep(.20,.34,p)*(1-smoothstep(.75,.94,p)),
    collapse: smoothstep(.25,.72,p),
    currents: smoothstep(.16,.30,p)*(1-smoothstep(.72,.98,p)),
  }
}

// In crater-radius units. A short cluster on one fault segment and a
// separate opening across the basin, with long inactive stretches between.
const vents = [
  { x:.12, z:-.08, radius:.158, start:.40, open:.43 },
  { ...calderaBoundaryPoint(1,.42,.76), radius:.113, start:.55, open:.59 },
  { ...calderaBoundaryPoint(1,.94,.83), radius:.078, start:.55, open:.59 },
  { ...calderaBoundaryPoint(1,3.65,.68), radius:.095, start:.55, open:.59 },
]

export function calderaVentSites(crater: number, ring: boolean) {
  return vents.slice(0,ring ? vents.length : 1).map(v=>({x:v.x*crater,z:v.z*crater}))
}

/** Flared, broken mouths narrowing into steep throats. The cuts travel
 * with the collapsing block and survive the later resurgent uplift. */
export function calderaVentDepth(crater:number, x:number, z:number, progress=1) {
  if (progress<.40 || Math.abs(x)>crater*1.5 || Math.abs(z)>crater*1.2) return 0
  for (const v of vents) {
    const dx=x/crater-v.x, dz=z/crater-v.z
    if (Math.abs(dx)>v.radius*1.4 || Math.abs(dz)>v.radius*1.4) continue
    const a=Math.atan2(dz,dx)
    const edge=1+.12*Math.cos(2*a+v.x)+.07*Math.sin(5*a+v.z)+.04*Math.cos(7*a)
    const r=Math.hypot(dx,dz)/(v.radius*edge)
    const cut=.68*(1-smoothstep(.12,.68,r))+.32*(1-smoothstep(.25,1,r))
    if (cut>0) return crater*v.radius*1.14*cut*smoothstep(v.start,v.open,progress)
  }
  return 0
}

/** Broad coherent floor drop, independent of the camera azimuth. */
export function calderaFloorDepth(crater: number, height: number, x: number, z: number, damage: number) {
  const r=calderaRadius(crater,x,z)
  return height*.5*(1-smoothstep(.65,1,r/crater))*clamp(damage/.4,0,1)
}
