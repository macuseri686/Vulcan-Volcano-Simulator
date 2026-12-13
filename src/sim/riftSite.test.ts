import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { registerDem, surveyWindow, valleyHeight } from './dem'
import { fissures, fissureTrace, fieldAt, fissureSection, fractureLines } from './fissure'

it('registers Parkfield survey pixels and all lava outlets on the San Andreas strike',()=>{
  for (const width of [1024,1536]) {
    const pixels=new Uint16Array(width*width)
    const origin=width/2-width/32
    pixels[width/2*width+origin]=1
    const tile=surveyWindow('fault',{width,height:width,span:70000,data:pixels})
    expect(tile.data[tile.width/2*tile.width+tile.width/2]).toBe(1)
    expect(tile.span).toBe(65625)
  }
  const field=fieldAt('fault')
  for (const {x,z,focus} of field.sources) {
    // UCERF3 section 32 strikes approximately N40°W.
    expect(Math.abs(x-z*Math.tan(40*Math.PI/180))).toBeLessThan(76)
    const line=fractureLines(z,'fault').find(l=>l.id===focus)!
    expect(fissureSection(x,z,'fault')?.cut).toBeCloseTo(line.taper)
  }
  for (const v of field.feeds) expect(v.x).toBeCloseTo(fissureTrace(v.z,'fault'))
})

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
