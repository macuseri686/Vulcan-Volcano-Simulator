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
  varying vec2 vUv;
  varying vec3 vSurface;
  varying vec3 vSurfaceNormal;
  varying float vPhase;
  varying float vViewDist;
  ${GLSL_NOISE}
  void main() {
    vUv = uv;
    vPhase = aPhase;
    vSupplyEnd = aSupplyEnd;
    vec3 p = position;
    if (uLake > 0.5) {
      float shore = smoothstep(0.0, 12.0, aShore);
      // Low, irregular heave: the shoreline stays fixed while melt overturns.
      float heave = vnoise(p.xz * 0.022 + vec2(uTime * 0.09, -uTime * 0.06));
      float swell = vnoise(p.xz * 0.055 - vec2(uTime * 0.12, uTime * 0.07));
      float upwelling = pow(max(0.0, vnoise(p.xz * 0.032 + uTime * 0.065) - 0.57) * 2.8, 2.0);
      p.y += shore * ((heave - 0.5) * 5.0 + (swell - 0.5) * 2.0 + upwelling * 9.0);
      // A small pinned meniscus and uneven chilled lip. Keep this sub-metre:
      // capillarity should not make a metre-high ring around a lava lake.
      float meniscus = 0.32 * exp(-aShore / 1.4);
      float crustLip = 0.22 * exp(-aShore / 3.0) * vnoise(p.xz * 0.45 + 7.1);
      p.y += meniscus + crustLip;
    }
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
  varying vec2 vUv;
  varying vec3 vSurface;
  varying vec3 vSurfaceNormal;
  varying float vPhase;
  varying float vViewDist;
  ${GLSL_NOISE}

  // Continuous 3D material coordinates: no ribbon-width stretching, pinched
  // metric UVs, or repeating source-image tile.
  float stone(vec3 p) {
    return (vnoise(p.xy) + vnoise(p.yz + 17.3) + vnoise(p.zx + 31.7)) / 3.0;
  }
  float field(vec3 p) {
    return stone(p) * 0.62 + stone(p * 2.07 + 13.1) * 0.26 +
      stone(p * 4.31 - 7.7) * 0.12;
  }
  void main() {
    float finish = vSupplyEnd > 0.0 ? vSupplyEnd : 1.0;
    float rev = clamp((uReveal - vPhase) / max(finish - vPhase, 0.001), 0.0, 1.0);
    float tip = rev - pow(abs(vUv.x - 0.5) * 2.0, 2.0) * 0.025;
    if (uLake < 0.5 && vUv.y > tip) discard;
    if (uLake > 0.5 && uReveal < 0.001) discard;
    vec3 n = vSurfaceNormal * inversesqrt(max(dot(vSurfaceNormal, vSurfaceNormal), 1e-12));
    if (uLake > 0.5) {
      vec3 surfaceCross = cross(dFdx(vSurface), dFdy(vSurface));
      n = surfaceCross * inversesqrt(max(dot(surfaceCross, surfaceCross), 1e-12));
      if (n.y < 0.0) n = -n;
    }
    // Slow convection on the lake, gravity-aligned advection on the slopes.
    // Advection must not depend on each terrain face's normal: that creates
    // discontinuous texture coordinates along the draped mesh's edges.
    vec3 drift = mix(vec3(uTime * 0.7, -uTime * 1.8, -uTime * 0.4),
      vec3(uTime * 0.55, 0.0, -uTime * 0.32), uLake);
    vec3 p = (vSurface - drift) * 0.055;
    p += vec3(uSeed * 9.1);
    vec3 warp = vec3(stone(p * 0.23), stone(p * 0.23 + 31.1), stone(p * 0.23 - 13.7));
    p += (warp - 0.5) * 3.5;
    float raftField = field(p * 0.5);
    float grain = field(p * 3.7);
    float veinField = field(p * 1.7 + warp);
    float aa = max(fwidth(veinField), 0.006);
    float cracks = 1.0 - smoothstep(0.016, 0.016 + aa * 2.0, abs(veinField - 0.49));
    float raft = smoothstep(0.38, 0.57, raftField + (grain - 0.5) * 0.18);
    float across = smoothstep(0.0, 0.17, min(vUv.x, 1.0 - vUv.x));
    float shore = smoothstep(0.02, 0.22, 1.0 - length(vUv * 2.0 - 1.0));
    float margin = mix(across, shore, uLake);
    float melt = (1.0 - raft) * 0.60 + cracks * 0.85;
    melt *= mix(0.18, 1.0, margin);
    float heat = clamp(uHeat, 0.0, 1.0);
    float temperature = clamp(melt * 0.9 + grain * 0.28, 0.0, 1.0);
    float thermalColor = smoothstep(700.0, 1200.0, uTemperature);
    vec3 incandescent = mix(vec3(0.85, 0.018, 0.001), vec3(5.2, 2.1, 0.5), temperature * thermalColor);
    vec3 cold = vec3(0.018, 0.016, 0.015) * (0.65 + grain) * uDaylight;
    // Real HDR radiance feeds bloom; dark plates still have a cool, rough skin.
    vec3 col = cold + incandescent * pow(max(melt, 0.0), 1.45) * uRadiance;
    if (uBasaltField>.5) {
      // Thin basalt skins over quickly. Orange channels and incandescent
      // seams remain visible between large drifting rafts of cooled crust.
      float skin=field(p*.16+warp*.6);
      float exposed=1.0-smoothstep(.38,.59,skin+raft*.08);
      float liquid=clamp(.1+exposed*.73+cracks*.37,0.0,1.0)*margin;
      float supply=1.0;
      if (vSupplyEnd>0.0) {
        float cutoff=vSupplyEnd-.06+vUv.y*.12;
        liquid=max(liquid,margin*(.34+.5*(1.0-smoothstep(.0,.045,tip-vUv.y))));
        supply=1.0-smoothstep(cutoff,cutoff+.22,uReveal);
      }
      col=cold+vec3(3.8,.49,.018)*pow(liquid,1.65)*supply*uRadiance;
    }
    // Shape-from-relief on close crust, not a perfectly flat printed sheet.
    vec3 view = normalize(cameraPosition - vSurface);
    float roughLight = clamp(dot(n, normalize(vec3(-0.4, 0.8, 0.3))), 0.0, 1.0);
    col += vec3(0.045, 0.037, 0.03) * raft * roughLight * (0.4 + grain) * uDaylight;
    col += vec3(0.13, 0.035, 0.004) * pow(max(0.0, 1.0 - abs(dot(view, n))), 3.0) * heat;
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
    shore.setX(i, Math.min(shore.getX(i), Math.max(0, level - height(p.getX(i), p.getZ(i)))))
  }
  geometry.computeVertexNormals()
  return geometry
}
