import * as THREE from 'three'
import { GLSL_NOISE } from '../lib/noise'

export const lavaVertex = /* glsl */ `
  #include <fog_pars_vertex>
  attribute vec2 aMetric;
  attribute float aPhase;
  attribute float aShore;
  attribute float aSupplyEnd;
  varying float vSupplyEnd;
  uniform float uTime;
  uniform float uLake;
  uniform float uHeat;
  uniform float uBasaltField;
  uniform float uReveal;
  varying vec2 vUv;
  varying vec2 vChannel;
  varying float vShore;
  varying vec3 vSurface;
  varying vec3 vSurfaceNormal;
  varying float vPhase;
  varying float vViewDist;
  ${GLSL_NOISE}
  void main() {
    vUv = uv;
    vShore=aShore;
    #ifdef ROUTED_LAVA
      vChannel=aMetric;
    #else
      vChannel=position.xz;
    #endif
    vPhase = aPhase;
    vSupplyEnd = aSupplyEnd;
    vec3 p = position;
    if (uLake > 0.5) {
      float shore = smoothstep(0.0, 12.0, aShore);
      // Low, irregular heave: the shoreline stays fixed while melt overturns.
      float heave = vnoise(p.xz * 0.022 + vec2(uTime * 0.09, -uTime * 0.06));
      float swell = vnoise(p.xz * 0.055 - vec2(uTime * 0.12, uTime * 0.07));
      float upwelling = pow(max(0.0, vnoise(p.xz * 0.032 + uTime * 0.065) - 0.57) * 2.8, 2.0);
      p.y += shore * ((heave - 0.5) * 2.6 + (swell - 0.5) * 1.2 + upwelling * 4.0);
      // A small pinned meniscus and uneven chilled lip. Keep this sub-metre:
      // capillarity should not make a metre-high ring around a lava lake.
      float meniscus = 0.32 * exp(-aShore / 1.4);
      float crustLip = 0.22 * exp(-aShore / 3.0) * vnoise(p.xz * 0.45 + 7.1);
      p.y += meniscus + crustLip;
    }
    #ifdef ROUTED_LAVA
      // A convex moving core between two chilled, load-bearing levees.
      float side=abs(uv.x*2.-1.);
      float downstream=aMetric.y-uTime*(3.1+uBasaltField*2.6);
      float roll=vnoise(vec2(aMetric.x*.043,downstream*.036));
      float surge=smoothstep(.27,.9,uHeat);
      float fold=sin(downstream*.14+roll*5.+aMetric.x*.047);
      float swell=.72+surge*(.65+roll*2.6+fold*.64);
      #ifdef ERUPTION_CHANNEL
        float finish=aSupplyEnd>0. ? aSupplyEnd : 1.;
        float progress=clamp((uReveal-aPhase)/max(.001,finish-aPhase),0.,1.);
        float behind=(progress-uv.y)/max(.00001,aShore);
        swell+=surge*2.4*(1.-smoothstep(.05,.65,abs(behind-.27)));
      #endif
      p.y+=(1.-side*side)*swell
          +smoothstep(.49,.75,side)*(1.-smoothstep(.75,1.,side))*(1.6+roll);
    #endif
    vSurface = (modelMatrix * vec4(p, 1.0)).xyz;
    vSurfaceNormal = normalize(mat3(modelMatrix) * normal);
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    vViewDist = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

export const lavaFragment = /* glsl */ `
  precision highp float;
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uHeat;
  uniform float uRadiance;
  uniform float uBasaltField;
  uniform float uWaterline;
  varying float vSupplyEnd;
  uniform float uTemperature;
  uniform float uDaylight;
  uniform float uReveal;
  uniform float uLake;
  uniform float uSeed;
  #ifdef LAVA_CRUST
    uniform sampler2D tCrust;
    float grit(vec3 sampleData){
      return clamp((sampleData.r-.08-.1*sampleData.b)*6.25,0.,1.);
    }
  #endif
  varying vec2 vUv;
  varying vec2 vChannel;
  varying float vShore;
  varying vec3 vSurface;
  varying vec3 vSurfaceNormal;
  varying float vPhase;
  varying float vViewDist;
  ${GLSL_NOISE}

  void main() {
    float finish = vSupplyEnd > 0.0 ? vSupplyEnd : 1.0;
    float rev = clamp((uReveal - vPhase) / max(finish - vPhase, 0.001), 0.0, 1.0);
    float tip = rev - pow(abs(vUv.x - 0.5) * 2.0, 2.0) * 0.025;
    #ifdef ERUPTION_CHANNEL
      if (vUv.y > rev || rev <= 0.) discard;
    #else
      if (uLake < 0.5 && vUv.y > tip) discard;
    #endif
    if (uLake > 0.5 && uReveal < 0.001) discard;
    vec3 n = vSurfaceNormal * inversesqrt(max(dot(vSurfaceNormal, vSurfaceNormal), 1e-12));
    if (uLake > 0.5) {
      vec3 surfaceCross = cross(dFdx(vSurface), dFdy(vSurface));
      n = surfaceCross * inversesqrt(max(dot(surfaceCross, surfaceCross), 1e-12));
      if (n.y < 0.0) n = -n;
    }
    float side=abs(vUv.x*2.-1.);
    float clinkerNoise=vnoise(vSurface.xz*.07+uSeed);
    float bank=side+.27*(clinkerNoise-.5);
    #ifdef ERUPTION_CHANNEL
      // Work in channel widths, not percent of the entire route: a long
      // flow should have the same short, bulbous nose as a short spill.
      float scale=max(vShore,.00001);
      float behind=(rev-vUv.y)/scale;
      float along=vUv.y/scale;
      float lateral=vUv.x*2.-1.;
      float route=uSeed+vPhase*213.7;
      float bend=vnoise(vec2(along*.83,route+4.9));
      float spill=vnoise(vec2(along*1.64,route+8.7));
      float debris=clinkerNoise-.5;
      float offset=lateral-(bend-.5)*.35;
      // A continuous pair of lobes: when the two centres separate enough
      // to leave an island of bed exposed, each arm gets its own cooled rim.
      float outcrop=vnoise(vSurface.xz*.008+13.2);
      float fork=smoothstep(.48,.74,.62*vnoise(vec2(along*.6+3.7,route+1.3))+.38*outcrop)*
        smoothstep(.5,1.7,along);
      float toe=1.-smoothstep(.32,1.5,behind);
      float apron=1.-smoothstep(.35,1.8,(1.-vUv.y)/scale);
      float spread=.1*apron+.23*(spill-.5);
      float separation=.09+.38*fork+.055*apron;
      float radius=.56-.27*fork+spread;
      float stagger=(bend-.5)*.62;
      vec2 ends=max(vec2(0.),vec2(.46)-behind+vec2(max(stagger,0.),max(-stagger,0.)));
      vec2 crossFlow=(offset+vec2(separation,-separation))/
        max(vec2(.16),radius+vec2(stagger,-stagger)*.56);
      vec2 lobes=sqrt(crossFlow*crossFlow+ends*ends*4.73);
      float outline=min(lobes.x,lobes.y)+debris*.16;
      // Round the union where the arms meet, and feather the outer crust
      // into the available terrain envelope without clipping the hot core.
      outline-=.07*max(0.,1.-abs(lobes.x-lobes.y)*3.);
      bank=max(outline,side*side*1.04+debris*.075);
      if(bank>1.) discard;
      side=min(abs(crossFlow.x),abs(crossFlow.y));
    #endif
    float margin=mix(1.-smoothstep(.57,.98,bank),smoothstep(.4,11.,vShore),uLake);
    float heat=clamp(uHeat,0.,1.);
    float hot=smoothstep(760.,1220.,uTemperature);
    vec2 q=vChannel;
    if(uLake>.5) {
      // Lake overturn is local, with a pinned skin at the shoreline. Keep
      // the surface coordinates independent of the rising summit's height.
      vec2 cell=q*.011+uSeed;
      vec2 circulation=vec2(vnoise(cell+uTime*.043),vnoise(cell.yx-uTime*.036+12.7))-.5;
      q+=margin*(circulation*29.+vec2(sin(uTime*.19),cos(uTime*.12))*4.);
    } else {
      // Distances follow the bends of the channel in metres. A bounded
      // shear offset avoids stretching the skin as simulation time grows.
      float travel=uTime*(3.1+uBasaltField*2.6);
      q.y-=travel;
      q.y+=side*side*(8.+3.*sin(q.y*.035));
      q.x+=3.*(vnoise(q*.036)-.5);
    }
    // Successive folds entrain and stretch broken skin. The outer clinker
    // stays fixed to the bank while incandescent material rolls past it.
    mat2 turn=mat2(.8,.6,-.6,.8);
    vec2 warp=vec2(vnoise(q*.041+uSeed),vnoise(q.yx*.057+19.3))-.5;
    vec2 skin=q+warp*mix(12.,17.,uLake);
    float breadth=vnoise(skin*mix(vec2(.055,.026),vec2(.033),uLake)+uSeed);
    float eddy=vnoise(turn*skin*.132+warp*2.);
    vec2 folded=skin+vec2(eddy,breadth)*5.;
    float shear=vnoise(folded*vec2(.26,.083)+warp*3.);
    float crease=abs(2.*vnoise(turn*folded*.29+shear*1.8)-1.);
    float pixel=length(fwidth(q));
    float fine=1.-smoothstep(.32,2.8,pixel);
    float grain=mix(.5,vnoise(turn*folded*.91+vec2(shear,crease)*1.9),fine);
    float rock=vnoise(vSurface.xz*.38);
    float fracture=0.;
    #ifdef LAVA_CRUST
      // Mip-filtered gravel at two scales breaks up smooth folds without
      // resolving more geometry. The cooled banks retain world coordinates.
      vec3 slag=texture2D(tCrust,(q+warp*5.)*vec2(.057,.035)+.047*vec2(shear,eddy)).rgb;
      vec3 chips=texture2D(tCrust,turn*q*.153+vec2(eddy,grain)*.074).rgb;
      vec3 basalt=texture2D(tCrust,vSurface.xz*.065+clinkerNoise*.056).rgb;
      rock=clamp(.5+(grit(basalt)-.5)*1.65+(rock-.5)*.43-.21*basalt.g,0.,1.);
      grain=clamp(.5+(grit(slag)-.5)*1.23+(grit(chips)-.5)*.93+(grain-.5)*.49,0.,1.);
      fracture=slag.g*(.28+.72*grit(chips));
    #endif
    float wrinkle=1.-smoothstep(.02,.28,crease);
    float skinField=breadth*.31+eddy*.22+shear*.19+grain*.28;
    float cracks=wrinkle*smoothstep(.22,.64,shear)*(1.-smoothstep(1.,6.,pixel));
    float rim=1.-smoothstep(.02,.19,abs(skinField-.54));
    float core=1.-smoothstep(.16,.69,bank+.35*(breadth-.5));
    float front=(1.-smoothstep(0.,.05,tip-vUv.y))*(1.-smoothstep(.91,1.,rev));
    #ifdef ERUPTION_CHANNEL
      front=toe*(1.-smoothstep(.94,1.,rev));
    #endif
    float fresh=mix(.115*core+.095*front,.13*smoothstep(.44,.77,eddy),uLake);
    float exposed=smoothstep(.36,.72,skinField+fresh-.06*uBasaltField);
    float supply=1.;
    if(vSupplyEnd>0.) {
      float cutoff=vSupplyEnd-.06+vUv.y*.12;
      supply=1.-smoothstep(cutoff,cutoff+.22,uReveal);
    }
    float mobile=clamp(margin+margin*(1.-margin)*1.65*(rock-.5),0.,1.)*supply;
    float melt=clamp(.02+.09*rim+.23*cracks+.32*fracture+exposed*(.46+.27*shear+.24*grain),0.,1.)*mobile;
    // Broken slag margins cool first; the last visible heat survives as
    // red hairline fractures between rough charcoal plates.
    vec3 view=normalize(cameraPosition-vSurface);
    float clinker=mix(rock,grain,mobile);
    // Perturb the world normal with the height gradient on the displaced
    // surface. Filter fine relief before it can shimmer in distant views.
    float height=mix(rock*.72,(1.-exposed)*.86+.38*shear-.23*grain-.22*cracks-.12*fracture,mobile);
    vec3 dx=dFdx(vSurface),dy=dFdy(vSurface);
    vec3 sx=cross(dy,n),sy=cross(n,dx);
    float area=dot(dx,sx);
    vec3 gradient=(sx*dFdx(height)+sy*dFdy(height))*sign(area)/max(abs(area),.0001);
    n=normalize(n-gradient*(.44+fine*.76));
    float relief=.36+.64*clamp(n.y,0.,1.);
    vec3 crust=mix(vec3(.012,.011,.012),vec3(.088,.073,.061),clinker*clinker);
    crust*=relief*(.66+.62*rock)*uDaylight;
    float temp=clamp(hot*(.38+.62*melt)+.12*cracks,0.,1.);
    vec3 molten=mix(vec3(1.15,.018,.001),vec3(4.6,.46,.012),smoothstep(.21,.82,temp));
    molten=mix(molten,vec3(6.1,2.28,.32),smoothstep(.82,1.,temp));
    float power=uRadiance*melt*(.23+.77*melt)*(.46+.61*relief+.48*(grain-.5));
    vec3 col=crust+molten*power;
    col+=vec3(.56,.042,.003)*(rim*.45+cracks)*mobile*smoothstep(.24,.87,heat)*(.38+.62*clinkerNoise);
    col+=vec3(.36,.058,.009)*uRadiance*margin*(1.-mobile)*smoothstep(.42,.92,rock)*(.25+.75*relief);
    col+=vec3(.12,.044,.013)*pow(max(0.0, 1.0 - abs(dot(view, n))), 3.0)*heat*mobile;
    if(vSurface.y<=uWaterline) discard;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

/** Interior subdivisions are needed for real surface heave; a triangle fan cannot move. */
export function lakeSurfaceGeometry(shores: Float32Array, rings = 40) {
  const segments = shores.length
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [], shoreDistances: number[] = []
  for (let ring = 0; ring <= rings; ring++) {
    // Concentrate geometry at the contact line to resolve the meniscus.
    const f = 1 - Math.pow(1 - ring / rings, 1.7)
    for (let j = 0; j <= segments; j++) {
      const a = j / segments * Math.PI * 2
      const radius = shores[j % segments] * f
      positions.push(Math.cos(a) * radius, 0, Math.sin(a) * radius)
      uvs.push(0.5 + Math.cos(a) * f * 0.5, 0.5 + Math.sin(a) * f * 0.5)
      shoreDistances.push(shores[j % segments] * (1 - f))
      if (ring < rings && j < segments) {
        const i = ring * (segments + 1) + j
        indices.push(i, i + 1, i + segments + 1, i + 1, i + segments + 2, i + segments + 1)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('aMetric', new THREE.Float32BufferAttribute(positions.flatMap((v, i) => i % 3 === 1 ? [] : [v]), 2))
  geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3), 1))
  geometry.setAttribute('aShore', new THREE.Float32BufferAttribute(shoreDistances, 1))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Clip a horizontal pool to its actual bed, retaining exposed islands/domes. */
export function clipLakeToBed(
  source: THREE.BufferGeometry,
  height: (x: number, z: number) => number,
  level: number,
) {
  const steps = clipLakeToBedSteps(source, height, level)
  let next = steps.next()
  while (!next.done) next = steps.next()
  return next.value
}

export function* clipLakeToBedSteps(
  source: THREE.BufferGeometry,
  height: (x: number, z: number) => number,
  level: number,
  spillLength = 0,
): Generator<void, THREE.BufferGeometry> {
  const position = source.getAttribute('position')
  const names = Object.keys(source.attributes)
  const sizes = names.map(name => source.getAttribute(name).itemSize)
  const offsets = sizes.map((_, i) => sizes.slice(0, i).reduce((a, b) => a + b, 0))
  const output = names.map(() => [] as number[])
  const index = source.index!
  const vertex = (id: number) => names.flatMap((name, i) =>
    Array.from({ length: sizes[i] }, (_, axis) => source.getAttribute(name).getComponent(id, axis)))
  for (let i = 0; i < index.count; i += 3) {
    if (i % 192 === 0) yield
    const polygon = [0, 1, 2].map(j => vertex(index.getX(i + j)))
    const depths = [0, 1, 2].map(j => {
      const id = index.getX(i + j)
      return level - height(position.getX(id), position.getZ(id))
    })
    const clipped: number[][] = []
    for (let j = 0; j < 3; j++) {
      const next = (j + 1) % 3
      if (depths[j] >= 0) clipped.push(polygon[j])
      if ((depths[j] >= 0) !== (depths[next] >= 0)) {
        const t = depths[j] / (depths[j] - depths[next])
        clipped.push(polygon[j].map((v, k) => v + (polygon[next][k] - v) * t))
      }
    }
    for (let j = 1; j < clipped.length - 1; j++)
      for (const v of [clipped[0], clipped[j], clipped[j + 1]])
        names.forEach((_, k) => output[k].push(...v.slice(offsets[k], offsets[k] + sizes[k])))
  }
  const geometry = new THREE.BufferGeometry()
  names.forEach((name, i) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(output[i], sizes[i])))
  const p = geometry.getAttribute('position')
  const shore = geometry.getAttribute('aShore')
  for (let i = 0; i < p.count; i++) {
    if (i % 192 === 0) yield
    const depth=Math.max(0,level-height(p.getX(i),p.getZ(i)))
    const distance=shore.getX(i)
    // On a breached rim the outer edge may still be over submerged bed.
    // Roll the overflow down onto the apron instead of leaving a flat ledge.
    if(spillLength>0 && distance<spillLength){
      const t=1-distance/spillLength
      p.setY(i,-Math.max(0,depth-1)*t*t*(3-2*t))
    }
    shore.setX(i,Math.min(distance,depth))
  }
  geometry.computeVertexNormals()
  return geometry
}
