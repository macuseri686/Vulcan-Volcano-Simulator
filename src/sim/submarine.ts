import { smoothstep } from '../lib/noise'
import { FORMATION_EVENTS } from './formation'

/** A scalloped throat and raised broken rim. The floor opens before the
 * first extrusion, then rises with the seamount rather than filling in. */
export function rimRadius(a:number){
  return 99*(1+.09*Math.sin(3*a)+.045*Math.cos(7*a))
}

export function submarineVent(x:number,z:number) {
  const r=Math.hypot(x,z)
  if (r>190) return 0
  const a=Math.atan2(z,x)
  const d=r*99/rimRadius(a)
  return 86*(1-smoothstep(42,91,d))-20*Math.exp(-(((d-99)/24)**2))
}

// Multiple tongues bud off each extrusion. Each child follows the same
// feeder up to its fork, with a common travel clock and no detached pieces.
export const tongues=FORMATION_EVENTS.submarine.flatMap((event,i)=>
  [0,1].flatMap(side=>[-1,0,1].map(branch=>({
    angle:event.angle+side*(3.3+.35*Math.sin(i)), start:event.start+.023*side, end:event.end, branch,
    reach:212+44*Math.sin(i*4.7+side*4)+branch*23, seed:i*13+branch+side*17,
  }))))
export type Tongue=typeof tongues[number]

export function tonguePoint(flow:Tongue,t:number) {
  const fork=smoothstep(.21,.85,t)
  const a=flow.angle+.16*Math.sin(5*t+flow.angle)+flow.branch*fork*.35
  const r=62+t*(flow.reach-flow.branch*23+flow.branch*fork*23)
  return {x:r*Math.cos(a),z:r*Math.sin(a),angle:a}
}
