import * as THREE from 'three'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'

/** Depth-aware HDR effects. All radiance is composed before OutputPass. */
export class AtmospherePass extends ShaderPass {
  sun?: THREE.DirectionalLight

  override render(...args: Parameters<ShaderPass['render']>) {
    // RenderPass updates both the projection and the depth attachment. Bind
    // them here, after that draw, including on the first frame after resize.
    const u=this.uniforms
    if (this.sun) {
      u.uShadowMatrix.value.copy(this.sun.shadow.matrix)
      u.tSunShadow.value=this.sun.shadow.map?.depthTexture ?? null
      u.uShadowReady.value=this.sun.castShadow && u.tSunShadow.value ? 1 : 0
    }
    super.render(...args)
  }

  constructor() {
    super({
      uniforms: {
        tDiffuse: { value: null }, tDepth: { value: null },
        tSunShadow: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() },
        uShadowReady: { value: 0 },
        uInverseProjection: { value: new THREE.Matrix4() },
        uCameraWorld: { value: new THREE.Matrix4() },
        uCamera: { value: new THREE.Vector3() },
        uSun: { value: new THREE.Vector3(.5, .8, 0) },
        uSunColor: { value: new THREE.Color() },
        uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
        uSunPower: { value: 1 },
        uDiveDepth: { value: -1e6 },
        uSubseaVent: {value:new THREE.Vector4()},
        uFogColor: { value: new THREE.Color() },
        uDensity: { value: 0 }, uLayer: { value: 1500 },
        uWeather: { value: 0 }, uCloudBase: { value: 5000 },
        uTime: { value: 0 },
        uSteps: { value: 12 }, uHeatCount: { value: 0 },
        uHeat: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) },
        uHeatDepth: { value: new Float32Array(12) },
        uResolution: { value: new THREE.Vector2(1280, 720) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }
      `,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D tDiffuse, tDepth;
        uniform highp sampler2DShadow tSunShadow;
        uniform mat4 uShadowMatrix;
        uniform float uShadowReady;
        uniform mat4 uInverseProjection, uCameraWorld;
        uniform vec3 uCamera, uSun, uSunColor, uFogColor;
        uniform vec3 uSunDirection;
        uniform float uSunPower, uDiveDepth;
        uniform vec4 uSubseaVent;
        uniform float uDensity, uLayer, uTime;
        uniform float uWeather,uCloudBase;
        uniform int uSteps, uHeatCount;
        uniform vec4 uHeat[12];
        uniform float uHeatDepth[12];
        uniform vec2 uResolution;
        float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
        float noise(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
        }
        vec3 viewAt(vec2 uv, float depth) {
          vec4 p = uInverseProjection * vec4(uv*2.-1., depth*2.-1., 1.);
          return p.xyz / p.w;
        }
        // Trace to the seabed or the air/water boundary, whichever comes
        // first. Distances are in metres, with survey-scale visibility.
        vec3 submerged(vec3 ray, float range) {
          vec3 color=texture2D(tDiffuse,vUv).rgb;
          float surface=ray.y>0. ? max(0.,uDiveDepth)/ray.y : 1.e9;
          float path=min(range,surface);
          vec3 p=uCamera+ray*path;
          vec3 sun=-refract(-uSunDirection,vec3(0.,1.,0.),.75);
          float daylight=uSunPower*exp(-uDiveDepth*.0045);
          float phase=pow(max(dot(ray,sun),0.),12.);
          vec3 water=vec3(.009,.067,.108)*(.94+ray.y*.52)+daylight*vec3(.012,.16,.23)*(.7+ray.y*.35+phase);
          // Wind-ruffled Snell window and total internal reflection beyond
          // the critical angle. The sky itself must not leak through at depth.
          if (surface<range) {
            vec2 q=p.xz*.23;
            vec2 waves=vec2(noise(vec3(q,uTime*.41)),noise(vec3(q.yx*1.9,-uTime*.54)))-.5;
            vec3 n=normalize(vec3(waves.x*.26,1.,waves.y*.26));
            float window=smoothstep(.655,.68,dot(n,ray));
            float glint=pow(max(0.,dot(normalize(ray+n*.18),sun)),240.);
            color=mix(water*1.4,vec3(.32,.72,.87)*(.09+uSunPower*(.6+waves.y*.34+glint*3.)),window);
          } else {
            float bottomDepth=max(0.,uDiveDepth-ray.y*range);
            vec2 q=(p.xz+sun.xz*bottomDepth/sun.y)*.26;
            float wave=noise(vec3(q,uTime*.32))+noise(vec3(q.yx*1.62,-uTime*.23));
            float focus=exp(-abs(wave-1.)*16.)*exp(-bottomDepth*.055)*uSunPower;
            // A broad survey lamp reveals nearby rock below the photic zone.
            float lamp=exp(-3.*dot(vUv-.5,vUv-.5))/(1.+path*path*.0000038);
            float hot=smoothstep(.32,1.1,color.r-color.b);
            color*=mix(vec3(.31,.69,.8)*(.65+daylight+focus*2.)+lamp*4.2,vec3(1.),hot);
            color+=vec3(.052,.098,.114)*lamp*(1.-hot);
          }
          vec3 transmit=exp(-path*vec3(.0039,.0021,.00165));
          vec3 result=mix(water,color,transmit);
          // March only in water, stopping at the first rock or the surface.
          // Project the refracted light path back onto the moving wave field.
          float stepLen=min(path,1100.)/float(uSteps);
          float jitter=hash(vec3(floor(gl_FragCoord.xy),4.));
          vec3 volume=vec3(0.);
          for(int i=0;i<16;i++){
            if(i>=uSteps)break;
            float d=(float(i)+.32+.36*jitter)*stepLen;
            vec3 s=uCamera+ray*d;
            float depth=uDiveDepth-ray.y*d;
            vec2 uv=s.xz+sun.xz*depth/sun.y;
            float swell=noise(vec3(uv*.012,uTime*.064));
            float lens=noise(vec3(uv*.036+swell*1.75,uTime*.14));
            float shafts=smoothstep(.41,.86,lens)*(.28+swell);
            float sediment=noise(vec3(s.xz*.016,s.y*.022+uTime*.14));
            float light=uSunPower*exp(-depth*.0034)*(.16+shafts*2.4);
            if(uShadowReady>.5){
              vec3 sc=(uShadowMatrix*vec4(s,1.)).xyz;
              if(all(greaterThan(sc,vec3(0.)))&&all(lessThan(sc,vec3(1.))))
                light*=.15+.85*texture(tSunShadow,sc-vec3(0.,0.,.0003));
            }
            vec3 offset=s-uSubseaVent.xyz;
            float glow=uSubseaVent.w*exp(-dot(offset,offset)*.00013);
            vec3 scatter=vec3(.065,.38,.56)*light*(.56+phase)
              +vec3(.72,.135,.025)*glow;
            volume+=scatter*(.45+sediment)*exp(-d*.0028)*stepLen*.0038;
          }
          return result+volume;
        }
        void main() {
          float depth = texture2D(tDepth, vUv).r;
          vec3 view = viewAt(vUv, depth);
          float distanceToSurface = length(view);
          vec3 direction = normalize((uCameraWorld * vec4(view, 0.)).xyz);
          // Signed depth keeps lighting continuous across the interface.
          // Upward rays clear first; downward rays retain the water tint.
          float wet=smoothstep(-9.,7.,uDiveDepth-direction.y*4.);
          if (wet>=1.) {
            gl_FragColor=vec4(submerged(direction,distanceToSurface),1.);
            return;
          }
          float lengthOfRay = min(distanceToSurface, 30000.);
          float stepSize = lengthOfRay / float(uSteps);
          float transmittance = 1.;
          vec3 scatter = vec3(0.);
          float jitter = hash(vec3(gl_FragCoord.xy, 0.));
          float forwardScatter = .22 + pow(max(0.,dot(direction,uSunDirection)),8.)*.75;
          vec3 solarScatter = uSunColor*uSunPower*forwardScatter;
          for (int i = 0; i < 16; i++) {
            if (i >= uSteps) break;
            vec3 p = uCamera + direction * ((float(i)+jitter)*stepSize);
            float n = noise(p*.00065 + vec3(uTime*.006, 0., uTime*.002));
            float layer = exp(-abs(p.y - uLayer) / 750.);
            float d = uDensity * layer * smoothstep(.25,.8,n);
            if (uWeather > .5) {
              // Kilometre-scale precipitation curtains occupy world columns,
              // not screen pixels. Nearby ridges occlude them through depth.
              vec3 column = vec3(p.x*.00035-uTime*.002, 3.17, p.z*.00035-uTime*.0008);
              float bands = smoothstep(.32,.72,noise(column));
              float belowCloud = 1.-smoothstep(uCloudBase,uCloudBase+1000.,p.y);
              float falling = bands * belowCloud * .000045;
              // pow() with a negative base is undefined in GLSL and yields NaN,
              // which propagates through transmittance into black pixels.
              float dy = (p.y-uCloudBase)/850.;
              float cloud = exp(-dy*dy) * smoothstep(.25,.75,n) * .0003;
              d += (falling+cloud) * min(1.,uDensity/.000025);
            }
            float opacity = 1. - exp(-d*stepSize);
            vec4 shadowCoord = uShadowMatrix * vec4(p,1.);
            vec3 sc = shadowCoord.xyz / shadowCoord.w;
            float lit = 1.;
            if (uShadowReady > .5 && sc.x > 0. && sc.x < 1. && sc.y > 0. && sc.y < 1. && sc.z < 1. && sc.z > 0.)
              lit = texture(tSunShadow, vec3(sc.xy, sc.z - .0003));
            // In-scatter must include the scene fog colour: transmittance
            // already darkens the background, so dropping uFogColor here
            // turns dense weather (storms, snow) into black. Solar forward
            // scattering is added on top, modulated by shadowing.
            scatter += transmittance * opacity * ((uFogColor * .65 + solarScatter) * lit);
            transmittance *= 1.-opacity;
          }
          vec2 uv = vUv;
          float heatMask = 0.;
          for (int i = 0; i < 12; i++) {
            if (i >= uHeatCount) break;
            vec4 h = uHeat[i];
            vec2 q = uv - h.xy - vec2(sin(uTime*.2)*h.z*.12, h.z*.45);
            q.x *= uResolution.x/uResolution.y;
            q.y *= .65;
            float mask = (1.-smoothstep(h.z*.1,h.z,length(q))) * h.w;
            mask *= step(uHeatDepth[i] - 180., -view.z);
            heatMask = max(heatMask,mask);
          }
          float shimmer = noise(vec3(uv*vec2(140.,55.),uTime*2.))-.5;
          uv += vec2(shimmer*.0007, sin(uv.x*170.+uTime*8.)*.0012)*heatMask;
          vec3 col = texture2D(tDiffuse,clamp(uv,.001,.999)).rgb;
          // Screen-space occlusion towards the solar disc: mountains/clouds
          // interrupt the shafts rather than drawing an unoccluded halo.
          vec2 delta = uSun.xy-vUv;
          float visibility = 0.;
          for (int i = 1; i <= 8; i++) {
            vec2 tap = vUv + delta * float(i)/8.;
            float inside = step(0.,tap.x)*step(tap.x,1.)*step(0.,tap.y)*step(tap.y,1.);
            visibility += step(.9999,texture2D(tDepth,clamp(tap,.001,.999)).r)*inside;
          }
          float facing = max(0., 1.-length(delta)*.65);
          float shafts = visibility/8. * pow(facing,6.) * uSun.z * uSunPower;
          col = col*transmittance + scatter;
          col += uSunColor * shafts * .035;
          float flare = exp(-length(delta)*100.)*.06;
          vec2 ghost = vUv - (.5 + (.5-uSun.xy)*.4);
          float gr = (length(ghost)-.09)*90.;
          flare += exp(-gr*gr)*.008;
          col += uSunColor * flare * shafts;
          if(wet>0.) col=mix(col,submerged(direction,distanceToSurface),wet);
          gl_FragColor = vec4(col,1.);
        }
      `,
    })
  }
}
