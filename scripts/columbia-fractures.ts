import { regionalFractures, ruptureSpan, ruptureWidth } from '../src/sim/columbiaFractures'

// Cross sections for the offline displacement map and flow source pixels.
const rows=Array.from({length:1024},(_,j)=>regionalFractures(((j+.5)/1024-.5)*ruptureSpan))
console.log(JSON.stringify({rows,ruptureWidth,ruptureSpan}))
