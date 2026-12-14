import * as THREE from 'three'
import { expect, it } from 'vitest'
import { fissureSection, fractureLines, riftRelief } from '../sim/fissure'
import { RiftWalls } from './riftWalls'

it('resolves a dry branch between survey vertices and drapes on the same floor',()=>{
  const z=-2890
  const line=fractureLines(z).find(l=>!l.strength)!
  const x=line.x
  const points=[[x-41,z-39],[x,z+39],[x+41,z-39]]
  const sections=points.map(([x,z])=>fissureSection(x,z))
  const geometry=new THREE.BufferGeometry()
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points.flatMap(([x,z])=>[x,1900,z]),3))
  for (const [name,size] of Object.entries({aRift:4,aBreakTime:1,aSplat:4,aExtra:2,aShelter:1}))
    geometry.setAttribute(name,new THREE.BufferAttribute(new Float32Array(3*size),size))
  geometry.setIndex([0,1,2])
  geometry.computeVertexNormals()
  const ground=new THREE.Mesh(geometry)
  const survey=new RiftWalls(ground,sections)
  const packet=structuredClone(survey.pack())
  survey.dispose()
  const walls=new RiftWalls(ground,sections,undefined,packet)
  expect(walls.height(0,2,.25,.5,.25)).toBeCloseTo(1900)
  sections.forEach((s,i)=>geometry.attributes.position.setY(i,1900+(s ? riftRelief(s,1) : 0)))
  walls.update(1)
  expect(walls.height(0,2,.25,.5,.25)).toBeLessThan(1880)
  let area=0
  for (const [a,b,c] of walls.triangles(0,2,x-42,z-40,x+42,z+40)) {
    const center=a.clone().add(b).add(c).divideScalar(3)
    const v=(center.z-z+39)/78
    const w=(1-v+(center.x-x)/41)/2
    expect(walls.height(0,2,1-v-w,v,w)).toBeCloseTo(center.y,2)
    area+=Math.abs((b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x))/2
  }
  expect(area).toBeCloseTo(41*78,1)
  walls.dispose()
  expect(ground.children).toHaveLength(0)
  expect(geometry.drawRange.count).toBe(Infinity)
})
