import * as THREE from 'three'
import { WORLD_RADIUS } from '../sim/terrainMath'
import { AO_SIZE, terrainAO } from '../sim/terrainAO'

// Vertex-stage samplers leave the terrain's fragment texture budget available
// for materials. The world map covers the disc even at ground-level zoom.
export const TERRAIN_LIGHT_GLSL = `
  uniform sampler2D tSiteAO;
  uniform highp sampler2DShadow tRangeDepth;
  uniform mat4 uRangeMatrix;
  vec2 terrainLight(vec3 p) {
    float ao=textureLod(tSiteAO,p.xz/${(WORLD_RADIUS*2).toFixed(1)}+.5,0.).r;
    vec3 q=(uRangeMatrix*vec4(p,1.)).xyz*.5+.5;
    q.z-=.00012;
    float shadow=1.-texture(tRangeDepth,q);
    return vec2(1.-ao,shadow);
  }
`

/** A fixed, terrain-only far cascade. Camera movement never invalidates
 * it. Back faces alone cast into it so a sunlit slope cannot self-shadow. */
export class TerrainLight {
  private camera=new THREE.OrthographicCamera(-45000,45000,45000,-45000,1,110000)
  private scene=new THREE.Scene()
  private material=new THREE.MeshDepthMaterial({side:THREE.BackSide,colorWrite:false})
  private target:THREE.WebGLRenderTarget
  private direction=new THREE.Vector3()
  private version=-1
  private last=-Infinity
  private ao=new THREE.DataTexture(new Uint8Array([255]),1,1,THREE.RedFormat)
  readonly uniforms={
    tSiteAO:{value:this.ao},
    tRangeDepth:{value:null as THREE.DepthTexture|null},
    uRangeMatrix:{value:new THREE.Matrix4()},
  }

  constructor() {
    const size=3072
    const depth=new THREE.DepthTexture(size,size,THREE.UnsignedIntType)
    depth.compareFunction=THREE.LessEqualCompare
    depth.minFilter=depth.magFilter=THREE.LinearFilter
    this.target=new THREE.WebGLRenderTarget(size,size,{depthTexture:depth,format:THREE.RedFormat})
    this.uniforms.tRangeDepth.value=depth
  }

  setSite(id:string) {
    const pixels=terrainAO(id)
    const n=pixels ? AO_SIZE : 1
    this.ao.dispose()
    this.ao=new THREE.DataTexture(pixels??new Uint8Array([255]),n,n,THREE.RedFormat)
    this.ao.magFilter=this.ao.minFilter=THREE.LinearFilter
    this.ao.needsUpdate=true
    this.uniforms.tSiteAO.value=this.ao
    this.version=-1
  }

  update(renderer:THREE.WebGLRenderer,ground:THREE.Mesh,sun:THREE.Vector3,time:number) {
    const version=ground.geometry.attributes.position.version
    if (this.version>=0 && this.direction.equals(sun) &&
        (version===this.version || time-this.last<.35)) return
    this.version=version
    this.last=time
    this.direction.copy(sun)
    const camera=this.camera
    camera.position.copy(sun).multiplyScalar(sun.y<0 ? -55000 : 55000)
    camera.lookAt(0,0,0)
    camera.updateMatrixWorld()
    this.uniforms.uRangeMatrix.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    this.scene.clear()
    ground.traverseVisible(obj=>{
      if (obj instanceof THREE.Mesh) this.scene.add(new THREE.Mesh(obj.geometry,this.material))
    })
    const previous=renderer.getRenderTarget()
    renderer.setRenderTarget(this.target)
    renderer.render(this.scene,camera)
    renderer.setRenderTarget(previous)
  }

  dispose() {
    this.scene.clear()
    this.material.dispose()
    this.target.dispose()
    this.ao.dispose()
  }
}
