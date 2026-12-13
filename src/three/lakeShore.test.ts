import * as THREE from 'three'
import { expect,it } from 'vitest'
import { extendLakeLevels,lakeGround,refineLakeShore } from './lakeShore'

it('cuts a continuous waterline through high survey faces without lowering the headland',()=>{
  const side=9,step=50,level=1881
  const mask=Float32Array.from({length:side*side},(_,i)=>Math.min(1,Math.max(0,(i%side-2)/4)))
  const levels=extendLakeLevels(side,mask.map(w=>w>=.5 ? level : NaN))
  const grade=(x:number,z:number,y:number)=>lakeGround(x,z,y,side,step,mask,levels)
  expect(grade(-150,0,1960)).toBe(1960)
  expect(grade(0,0,1960)).toBe(level)
  expect(grade(50,0,1960)).toBeLessThan(level)
  const g=new THREE.BufferGeometry()
  g.setAttribute('position',new THREE.Float32BufferAttribute([-150,1960,-120,150,1960,-120,
    150,1960,120,-150,1960,120,-180,1960,0],3))
  g.setAttribute('aBaseHeight',new THREE.Float32BufferAttribute(new Float32Array(5).fill(1960),1))
  g.setAttribute('aCoast',new THREE.Float32BufferAttribute(new Float32Array(10),2))
  g.setIndex([0,2,1,0,4,3,0,3,2])
  g.computeVertexNormals()
  const mesh=new THREE.Mesh(g)
  const detail=refineLakeShore(mesh,new Uint8Array(5).fill(1),new Uint8Array([0,0,0,0,1]),grade)!
  expect(g.drawRange.count).toBe(3)
  expect(Array.from(g.index!.array.slice(0,3))).toEqual([0,4,3])
  const p=detail.geometry.attributes.position
  let crossings=0
  for (let i=0;i<p.count;i++) {
    if (Math.abs(p.getX(i))<.01) {
      expect(p.getY(i)).toBeCloseTo(level)
      crossings++
    } else if (p.getX(i)>0) expect(p.getY(i)).toBeLessThan(level)
  }
  expect(crossings).toBeGreaterThan(2)
})
