import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { smoothstep } from '../lib/noise'

/** Carry the level across the dry half of shoreline cells too. Otherwise a
 * bank slope jumps back to the unmodified DEM at the next grid diagonal. */
export function extendLakeLevels(side:number,levels:Float32Array) {
  const extended=levels.slice()
  for (let i=0;i<levels.length;i++) {
    if (!Number.isFinite(levels[i])) continue
    const row=Math.floor(i/side),col=i%side
    for (let r=Math.max(0,row-2);r<=Math.min(side-1,row+2);r++)
      for (let c=Math.max(0,col-2);c<=Math.min(side-1,col+2);c++)
        if (!Number.isFinite(extended[r*side+c])) extended[r*side+c]=levels[i]
  }
  return extended
}

export function lakeCoverage(x:number,z:number,side:number,step:number,mask:Float32Array,levels:Float32Array) {
  const u=x/step+(side-1)/2,v=z/step+(side-1)/2
  const col=Math.floor(u),row=Math.floor(v)
  if (col<0 || row<0 || col>=side-1 || row>=side-1) return 0
  const a=row*side+col,fx=u-col,fz=v-row
  if (!Number.isFinite(levels[a])) return 0
  return (mask[a]*(1-fx)+mask[a+1]*fx)*(1-fz)+
    (mask[a+side]*(1-fx)+mask[a+side+1]*fx)*fz
}

/** Form an actual sloping shore through the water plane at 50% coverage. */
export function lakeGround(x:number,z:number,y:number,side:number,step:number,
  mask:Float32Array,levels:Float32Array,coast?:THREE.BufferAttribute|THREE.InterleavedBufferAttribute,index=0) {
  const wet=lakeCoverage(x,z,side,step,mask,levels)
  if (wet<=.01) return y
  const level=levels[Math.floor(z/step+(side-1)/2)*side+Math.floor(x/step+(side-1)/2)]
  const influence=smoothstep(.01,.29,wet)
  const bank=level+Math.max(-3,(.5-wet)*13)
  const height=y+(bank-y)*influence
  // Negative coast weights are inland sediment, independent of sea level.
  coast?.setXY(index,-smoothstep(.08,.43,wet),height-level)
  return height
}

/** Coarse dry headlands can be hundreds of metres from their opposite,
 * submerged triangle corner. Subdivide only the faces straddling the lake,
 * keeping the inland heights and the existing terrain material. */
export function refineLakeShore(ground:THREE.Mesh, nearby:Uint8Array,moving:Uint8Array,
  grade:(x:number,z:number,y:number,coast?:THREE.BufferAttribute|THREE.InterleavedBufferAttribute,index?:number)=>number) {
  const source=ground.geometry,index=source.index!
  const count=Math.min(index.count,source.drawRange.count)
  const faces:number[]=[]
  // Partition only the currently visible range (rift detail owns the tail).
  let visible=count
  for (let i=count-3;i>=0;i-=3) {
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2)
    if (!(nearby[a] || nearby[b] || nearby[c]) || moving[a] || moving[b] || moving[c]) continue
    faces.push(a,b,c)
    visible-=3
    index.setXYZ(i,index.getX(visible),index.getX(visible+1),index.getX(visible+2))
    index.setXYZ(visible,a,b,c)
  }
  if (!faces.length) return
  index.needsUpdate=true
  source.setDrawRange(0,visible)
  const detail=new THREE.BufferGeometry()
  const n=Math.max(3,Math.min(12,Math.floor(Math.sqrt(240000/(faces.length/3)))))
  const stride=(n+1)*(n+2)/2
  const indices:number[]=[]
  for (const name of Object.keys(source.attributes)) {
    const attr=source.attributes[name],size=attr.itemSize
    const data=new Float32Array(faces.length/3*stride*size)
    let k=0
    for (let f=0;f<faces.length;f+=3) {
      const a=faces[f]*size,b=faces[f+1]*size,c=faces[f+2]*size
      for (let j=0;j<=n;j++) for (let i=0;i<=n-j;i++) {
        if (name==='position' && i+j<n) {
          const p=k/3,q=p+n+1-j
          indices.push(p,p+1,q)
          if (i+j<n-1) indices.push(p+1,q+1,q)
        }
        for (let d=0;d<size;d++) data[k++]=
          (attr.array[a+d]*(n-i-j)+attr.array[b+d]*i+attr.array[c+d]*j)/n
      }
    }
    detail.setAttribute(name,new THREE.BufferAttribute(data,size))
  }
  detail.setIndex(indices)
  const welded=mergeVertices(detail,.001)
  detail.dispose()
  const vertices=welded.attributes.position
  for (let i=0;i<vertices.count;i++) {
    const y=grade(vertices.getX(i),vertices.getZ(i),vertices.getY(i),welded.attributes.aCoast,i)
    vertices.setY(i,y)
    welded.attributes.aBaseHeight.setX(i,y)
  }
  const original=welded.attributes.normal.clone()
  welded.computeVertexNormals()
  const normals=welded.attributes.normal
  const normal=new THREE.Vector3(),smooth=new THREE.Vector3()
  for (let i=0;i<vertices.count;i++) {
    normal.fromBufferAttribute(normals,i)
    smooth.fromBufferAttribute(original,i)
    normal.lerp(smooth,1-smoothstep(0,.55,-welded.attributes.aCoast.getX(i))).normalize()
    normals.setXYZ(i,normal.x,normal.y,normal.z)
  }
  const mesh=new THREE.Mesh(welded,ground.material)
  mesh.castShadow=mesh.receiveShadow=true
  mesh.customDepthMaterial=ground.customDepthMaterial
  ground.add(mesh)
  return mesh
}
