import { smoothstep } from '../lib/noise'

/** Outer envelope for the mobile core, levees and lateral breakouts.
 * A steep chute confines the stream; on a bench it can pond and spread.
 * Test the two banks separately so a ridge deflects the flow downhill. */
export function lavaBanks(width:number, grade:number, progress:number, remaining:number,
  leftRise:number, rightRise:number, variation:number) {
  const bench=1-smoothstep(.07,.58,grade)
  const apron=1-smoothstep(.35,2.4,remaining/width)
  const radius=width*(.57+.34*bench+.27*apron)*(1-.32*progress**2)
  const head=Math.max(4,width*.12)
  const reach=(rise:number,skew:number)=>radius*(1+skew)*
    (1-.62*smoothstep(head*.45,head*2.2,rise)+.17*smoothstep(0,head*2,-rise))
  return {left:reach(leftRise,variation),right:reach(rightRise,-variation)}
}
