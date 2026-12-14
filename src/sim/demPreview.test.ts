import { expect, it } from 'vitest'
import { currentDemDetail, demDetail, prepareDemDetail, registerDem } from './dem'

it.each([32,33])('reads the same summit before and after the full %i-pixel survey',width=>{
  const id=`preview-${width}`
  const data=Uint16Array.from({length:width*width},(_,i)=>1000+((i*73)%227))
  registerDem(id,{width,height:width,data,offset:1000,span:8000,min:0,max:226})
  const previous=currentDemDetail().detail
  const summit=demDetail(id,0,0)
  expect(currentDemDetail().detail).toBe(previous)
  prepareDemDetail(id)
  expect(summit).toEqual(demDetail(id,0,0))
})
