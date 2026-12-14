import { smoothstep } from '../lib/noise'

// In this corner of the plate the channel field holds connected marine
// depths instead of Columbia drainage. South is +Z. The western lobe
// retreats first; the southern troughs impound meltwater until the ice
// clears Admiralty Inlet. Keep the collision and GPU clocks together.
export function inSalishSea(x:number,z:number){
  return x>-18300 && x<-5900 && z<-1950 && z>-26700
}

export function pugetHeight(t:number,ground:number,depth:number){
  const scour=smoothstep(.48,.70,t)*smoothstep(.015,.46,depth)
  return ground+(-8-129*depth-ground)*scour
}

export const PUGET_GLSL=/* glsl */`
  bool inSalishSea(vec2 w){
    return w.x> -18300. && w.x< -5900. && w.y< -1950. && w.y> -26700.;
  }
`
