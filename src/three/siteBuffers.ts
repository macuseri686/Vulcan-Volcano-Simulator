import * as THREE from 'three'

// Only CPU geometry crosses the worker boundary. Materials, textures and
// shader bindings stay on the renderer, including the shared terrain buffers.
export function packGeometry(g: THREE.BufferGeometry) {
  const attributes = Object.keys(g.attributes).map(name => {
    const a = g.getAttribute(name)
    return {name, array: a.array, size: a.itemSize, normalized: a.normalized}
  })
  return { attributes, index: g.index?.array, count: g.drawRange.count }
}

type PackedGeometry = ReturnType<typeof packGeometry>
const staged = new WeakMap<PackedGeometry,THREE.BufferGeometry>()

export function unpackGeometry(data: PackedGeometry) {
  const ready=staged.get(data)
  if (ready) return ready
  const g=new THREE.BufferGeometry()
  for (const { name, array, size, normalized } of data.attributes) {
    g.setAttribute(name, new THREE.BufferAttribute(array, size, normalized))
  }
  if (data.index) g.setIndex(new THREE.BufferAttribute(data.index, 1))
  g.setDrawRange(0, data.count)
  return g
}

/** Upload a few megabytes per frame while the previous map is still live.
 * Three updates attributes before testing material visibility; skip the
 * actual draw so staging doesn't compile a new program for every switch. */
export function* stageGeometry(renderer: THREE.WebGLRenderer, packets: PackedGeometry[], ready?:()=>boolean) {
  const scene=new THREE.Scene(), camera=new THREE.Camera()
  const target=new THREE.WebGLRenderTarget(1,1)
  const material=new THREE.MeshBasicMaterial({visible:false})
  const pending:THREE.BufferGeometry[]=[]
  let complete=false
  try {
    for (const packet of packets) {
      const geometry=new THREE.BufferGeometry()
      pending.push(geometry)
      const mesh=new THREE.Mesh(geometry,material)
      mesh.frustumCulled=false
      scene.add(mesh)
      geometry.boundingSphere=new THREE.Sphere()
      let bytes=0
      const attrs=packet.attributes
      for(const [i,a] of attrs.entries()) {
        geometry.setAttribute(a.name,new THREE.BufferAttribute(a.array,a.size,a.normalized))
        bytes+=a.array.byteLength
        if (i===attrs.length-1 && packet.index) geometry.setIndex(new THREE.BufferAttribute(packet.index,1))
        if (i!==attrs.length-1 && bytes<4*1024*1024) continue
        const previous=renderer.getRenderTarget()
        try {
          renderer.setRenderTarget(target)
          renderer.render(scene,camera)
        } finally {
          renderer.setRenderTarget(previous)
        }
        bytes=0
        yield
      }
      geometry.setDrawRange(0,packet.count)
      geometry.boundingSphere=null
      scene.remove(mesh)
      staged.set(packet,geometry)
    }
    // Retain ownership until the consumer can actually install the buffers.
    while (ready && !ready()) yield
    complete=true
  } finally {
    if (!complete) for (const geometry of pending) geometry.dispose()
    target.dispose()
    material.dispose()
  }
}
