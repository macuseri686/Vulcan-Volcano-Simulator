import * as THREE from 'three'
import { packGeometry, unpackGeometry } from './siteBuffers'
import { TERRAIN_SEGMENTS } from './terrainLayout'
import type { GroundTriangle } from './drape'
import { fissureSection, fractureLines, riftRelief, type RiftSection } from '../sim/fissure'

type Split = { edge:number; left:Face; right:Face }
type Face = Split | number

// Structured cloning a sparse array of hundreds of thousands of fracture
// records stalls the receiving thread. Transfer only the active samples.
export function packSections(sections:(RiftSection|undefined)[]) {
  const samples:number[]=[]
  sections.forEach((s,i)=>{
    if (s) samples.push(i,s.apron,s.cut,s.opening,s.end,s.banks,s.depth,s.onset,s.time)
  })
  return {length:sections.length,samples:Float64Array.from(samples)}
}

export function unpackSections({length,samples:s}:ReturnType<typeof packSections>) {
  const sections=new Array<RiftSection|undefined>(length)
  for(let i=0;i<s.length;i+=9) sections[s[i]]={
    apron:s[i+1],cut:s[i+2],opening:s[i+3],end:s[i+4],banks:s[i+5],depth:s[i+6],onset:s[i+7],time:s[i+8],
  }
  return sections
}

/** Split long edges only in the rupture corridor. Both incident faces use
 * the same midpoint, including at branch junctions and subdivision limits.
 * The scarps are the terrain itself, so no separate panels can poke through. */
export class RiftWalls {
  private roots=new Map<number,{face:Face;start:number;end:number}>()
  private parents:number[]=[]
  private sections:(RiftSection|undefined)[]=[]
  private offsets:number[]=[]
  private base:Float32Array
  private indices:number[]=[]
  private mesh:THREE.Mesh
  private last=-1

  pack() {
    return { geometry:packGeometry(this.mesh.geometry), roots:this.roots, sections:packSections(this.sections),
      parents:Int32Array.from(this.parents), offsets:Uint32Array.from(this.offsets) }
  }

  constructor(private ground:THREE.Mesh, coarse:(RiftSection|undefined)[], site?:string, data?:ReturnType<RiftWalls['pack']>) {
    if (data) {
      this.roots=data.roots
      this.sections=unpackSections(data.sections)
      this.parents=Array.from(data.parents)
      this.offsets=Array.from(data.offsets)
      this.base=new Float32Array(this.sections.length)
      const detail=unpackGeometry(data.geometry)
      this.indices=Array.from(detail.index!.array)
      this.mesh=new THREE.Mesh(detail,ground.material)
      this.mesh.castShadow=this.mesh.receiveShadow=true
      this.mesh.frustumCulled=false
      ground.add(this.mesh)
      return
    }
    const source=ground.geometry
    const pos=source.attributes.position
    const kept:number[]=[], removed:number[]=[]
    const x:number[]=[],z:number[]=[]
    const midpoint=new Map<number,number>()
    const corners=new Map<number,number>()
    const vertex=(a:number)=>{
      let i=corners.get(a)
      if (i!==undefined) return i
      i=x.length
      x.push(pos.getX(a)); z.push(pos.getZ(a))
      this.parents.push(a,-1)
      this.sections.push(coarse[a])
      corners.set(a,i)
      return i
    }
    const split=(a:number,b:number,c:number):Face=>{
      const ids=[a,b,c]
      let edge=-1, longest=0
      for (let k=0;k<3;k++) {
        const u=ids[k],v=ids[(k+1)%3]
        const length=(x[u]-x[v])**2+(z[u]-z[v])**2
        if (length<=Math.max(49,longest)) continue
        const mx=(x[u]+x[v])*.5,mz=(z[u]+z[v])*.5
        if (!fractureLines(mz,site).some(l=>Math.abs(l.x-mx)<l.width*1.8+Math.sqrt(length))) continue
        edge=k; longest=length
      }
      if (edge<0) return this.indices.push(a,b,c)-3
      const u=ids[edge],v=ids[(edge+1)%3],w=ids[(edge+2)%3]
      const key=Math.min(u,v)*2**26+Math.max(u,v)
      let m=midpoint.get(key)
      if (m===undefined) {
        m=x.length
        x.push((x[u]+x[v])*.5); z.push((z[u]+z[v])*.5)
        this.parents.push(u,v)
        this.sections.push(fissureSection(x[m],z[m],site))
        midpoint.set(key,m)
      }
      return {edge,left:split(u,m,w),right:split(m,v,w)}
    }
    const index=source.index!.array
    for (let i=0;i<index.length;i+=3) {
      const a=index[i],b=index[i+1],c=index[i+2]
      if (Math.abs(pos.getZ(a))>3400 ||
        !(coarse[a] || coarse[b] || coarse[c])) {
        kept.push(a,b,c)
        continue
      }
      const start=this.indices.length
      const face=split(vertex(a),vertex(b),vertex(c))
      if (typeof face==='number') {
        this.indices.length-=3
        kept.push(a,b,c)
      } else {
        this.roots.set(this.key(a,c),{face,start,end:this.indices.length})
        removed.push(a,b,c)
      }
    }
    // Keep all faces for the coarse mesh's normal and shelter calculations.
    index.set(kept)
    index.set(removed,kept.length)
    source.index!.needsUpdate=true
    source.setDrawRange(0,kept.length)
    const detail=new THREE.BufferGeometry()
    this.base=new Float32Array(x.length)
    for (const name of Object.keys(source.attributes)) {
      const size=source.attributes[name].itemSize
      detail.setAttribute(name,new THREE.BufferAttribute(new Float32Array(x.length*size),size))
      this.interpolate(name,detail)
    }
    for (let i=0;i<x.length;i++) {
      const s=this.sections[i]
      detail.attributes.aRift.setXYZW(i,s?.apron??0,s?.cut??0,s?.opening??0,s?.end??0)
      detail.attributes.aBreakTime.setX(i,s?.onset??0)
      if (this.parents[2*i+1]<0) this.offsets.push(i)
    }
    detail.setIndex(this.indices)
    this.mesh=new THREE.Mesh(detail,ground.material)
    this.mesh.castShadow=this.mesh.receiveShadow=true
    this.mesh.frustumCulled=false
    ground.add(this.mesh)
    this.update(0)
  }

  private interpolate(name:string,geometry=this.mesh.geometry) {
    const attr=this.ground.geometry.attributes[name]
    const dst=geometry.attributes[name], size=attr.itemSize
    for (let i=0;i<this.base.length;i++) {
      const a=this.parents[2*i],b=this.parents[2*i+1]
      for (let j=0;j<size;j++) dst.array[i*size+j]=b<0 ? attr.array[a*size+j]
        : (dst.array[a*size+j]+dst.array[b*size+j])*.5
    }
    dst.needsUpdate=true
  }

  update(p:number) {
    const g=this.mesh.geometry, pos=g.attributes.position
    const source=this.ground.geometry.attributes
    for (let i=0;i<this.base.length;i++) {
      const a=this.parents[2*i],b=this.parents[2*i+1],s=this.sections[i]
      const relief=s ? riftRelief(s,p) : 0
      this.base[i]=b<0 ? source.position.getY(a)-relief : (this.base[a]+this.base[b])*.5
      pos.setY(i,this.base[i]+relief)
    }
    pos.needsUpdate=true
    if (Math.abs(p-this.last)>.014 || p===1 || p===0) {
      for (const name of ['aSplat','aExtra','aShelter']) this.interpolate(name)
      this.last=p
    }
    g.computeVertexNormals()
    for (const i of this.offsets) {
      if (!this.sections[i]?.apron) g.attributes.normal.copyAt(i,source.normal,this.parents[2*i])
    }
  }

  private key(a:number,c:number) {
    return a*2+(c===a+TERRAIN_SEGMENTS ? 0 : 1)
  }

  /** Drape overflow on the same faces as the live height queries. */
  *triangles(a:number,c:number,minX:number,minZ:number,maxX:number,maxZ:number):Generator<GroundTriangle,boolean> {
    const root=this.roots.get(this.key(a,c))
    if (!root) return false
    const pos=this.mesh.geometry.attributes.position
    const point=(i:number)=>new THREE.Vector3().fromBufferAttribute(pos,this.indices[i])
    for (let i=root.start;i<root.end;i+=3) {
      const u=this.indices[i],v=this.indices[i+1],w=this.indices[i+2]
      if (Math.max(pos.getX(u),pos.getX(v),pos.getX(w))<minX ||
          Math.min(pos.getX(u),pos.getX(v),pos.getX(w))>maxX ||
          Math.max(pos.getZ(u),pos.getZ(v),pos.getZ(w))<minZ ||
          Math.min(pos.getZ(u),pos.getZ(v),pos.getZ(w))>maxZ) continue
      yield [point(i),point(i+1),point(i+2)]
    }
    return true
  }

  height(a:number,c:number,u:number,v:number,w:number) {
    let face=this.roots.get(this.key(a,c))?.face
    if (face===undefined) return
    while (typeof face!=='number') {
      if (face.edge===1) [u,v,w]=[v,w,u]
      else if (face.edge===2) [u,v,w]=[w,u,v]
      if (u>=v) { u-=v;v*=2;face=face.left }
      else { v-=u;u*=2;face=face.right }
    }
    const y=this.mesh.geometry.attributes.position
    return u*y.getY(this.indices[face])+v*y.getY(this.indices[face+1])+w*y.getY(this.indices[face+2])
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.ground.geometry.setDrawRange(0,Infinity)
  }
}
