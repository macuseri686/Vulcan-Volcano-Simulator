import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { registerDem, surveyWindow, valleyHeight } from './dem'
import { fissures, fissureTrace } from './fissure'

it('puts the principal fissures on the surveyed valley floor between the two scarps',()=>{
  const meta=JSON.parse(readFileSync('public/assets/dem/rift.json','utf8'))
  const bytes=readFileSync('public/assets/dem/rift.bin')
  const tile=surveyWindow('rift',{...meta,data:new Uint16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2)})
  registerDem('rift',tile)
  for (const {focus:z} of fissures) {
    const x=fissureTrace(z)
    const floor=valleyHeight(x,z)!
    const transect=Array.from({length:25},(_,i)=>valleyHeight(x+(i-12)*50,z)!)
    expect(floor-Math.min(...transect)).toBeLessThan(25)
    expect(Math.max(...transect)-floor).toBeGreaterThan(40)
  }
})
