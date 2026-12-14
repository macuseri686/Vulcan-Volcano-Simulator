import * as THREE from 'three'
import { rockGeometry } from './rockGeometry'

/** One instanced draw per drainage. Blocks ride the surge for a short
 * distance, tumble, then lodge partly buried in the deposited material. */
export function debrisMaterial(surface: Record<string,THREE.IUniform>, daylight: THREE.IUniform<number>) {
  return new THREE.ShaderMaterial({
    uniforms: {...THREE.UniformsLib.fog,uTime:surface.uTime,uSun:surface.uSun,uDaylight:daylight},
    fog:true,
    vertexColors:true,
    vertexShader: `
      #include <fog_pars_vertex>
      attribute vec4 aBlock;
      attribute vec4 aDrift;
      uniform float uTime;
      varying vec3 vNormal,vColor;
      void main(){
        float age=uTime-aBlock.w;
        float seed=aDrift.w;
        float t=clamp(age/(.7+seed),0.,1.);
        float run=1.-(1.-t)*(1.-t);
        float angle=seed*38.+run*4.;
        float c=cos(angle),s=sin(angle);
        mat2 turn=mat2(c,s,-s,c);
        vec3 p=position*vec3(1.,.81,.88);
        p.xy=turn*p.xy;
        vNormal=normal;
        vNormal.xy=turn*vNormal.xy;
        vColor=color*(.055+.105*seed);
        float size=.38+3.8*seed*seed*seed;
        p*=size*smoothstep(0.,.12,age);
        p+=aBlock.xyz+aDrift.xyz*run;
        float head=1.-smoothstep(.04,.65,abs(age-.14));
        p.y+=.42+1.85*(1.-smoothstep(.6,4.,age))+head*3.85+sin(t*3.14159)*size*.44;
        vec4 mvPosition=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform vec3 uSun;
      uniform float uDaylight;
      varying vec3 vNormal,vColor;
      void main(){
        float light=.38+.72*max(0.,dot(normalize(vNormal),uSun));
        gl_FragColor=vec4(vColor*vec3(1.,.87,.74)*light*uDaylight,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
}

export function laharDebris(blocks:number[],drift:number[],material:THREE.ShaderMaterial) {
  const base=rockGeometry(839,1)
  const geometry=new THREE.InstancedBufferGeometry()
  geometry.setIndex(base.index)
  for(const [name,attr] of Object.entries(base.attributes)) geometry.setAttribute(name,attr)
  geometry.setAttribute('aBlock',new THREE.InstancedBufferAttribute(new Float32Array(blocks),4))
  geometry.setAttribute('aDrift',new THREE.InstancedBufferAttribute(new Float32Array(drift),4))
  geometry.instanceCount=blocks.length/4
  const mesh=new THREE.Mesh(geometry,material)
  mesh.frustumCulled=false
  return mesh
}
