export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const invLerp = (a: number, b: number, v: number) => clamp((v - a) / (b - a || 1), 0, 1)

export function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1)
  return t * t * (3 - 2 * t)
}

/** 32-bit integer hash → [0,1) */
export function hash2i(x: number, y: number, seed = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

/** Smooth value noise in [0,1] */
export function valueNoise2(x: number, y: number, seed = 0) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const u = fade(fx)
  const v = fade(fy)
  const a = hash2i(ix, iy, seed)
  const b = hash2i(ix + 1, iy, seed)
  const c = hash2i(ix, iy + 1, seed)
  const d = hash2i(ix + 1, iy + 1, seed)
  return lerp(lerp(a, b, u), lerp(c, d, u), v)
}

/** Fractal brownian motion in [0,1] */
export function fbm2(
  x: number,
  y: number,
  octaves = 5,
  lacunarity = 2.03,
  gain = 0.5,
  seed = 0,
) {
  let amp = 0.5
  let freq = 1
  let sum = 0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(x * freq, y * freq, seed + i * 131)
    norm += amp
    amp *= gain
    freq *= lacunarity
  }
  return sum / norm
}

/** Ridged multifractal — sharp mountain crests, [0,1] */
export function ridged2(
  x: number,
  y: number,
  octaves = 5,
  lacunarity = 2.07,
  gain = 0.5,
  seed = 0,
) {
  let amp = 0.5
  let freq = 1
  let sum = 0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    let n = valueNoise2(x * freq, y * freq, seed + i * 197)
    n = 1 - Math.abs(n * 2 - 1)
    n *= n
    sum += amp * n
    norm += amp
    amp *= gain
    freq *= lacunarity
  }
  return sum / norm
}

/** Domain-warped fbm, gives convincing eroded geological shapes. */
export function warpedFbm2(x: number, y: number, seed = 0) {
  const wx = fbm2(x * 0.6 + 11.3, y * 0.6 - 4.2, 3, 2.1, 0.5, seed + 51)
  const wy = fbm2(x * 0.6 - 7.7, y * 0.6 + 9.1, 3, 2.1, 0.5, seed + 97)
  return fbm2(x + wx * 1.7, y + wy * 1.7, 5, 2.02, 0.52, seed)
}

/* ------------------------------------------------------------------ */
/* GLSL helpers (shared by several shaders)                            */
/* ------------------------------------------------------------------ */

export const GLSL_NOISE = /* glsl */ `
  float vhash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = vhash(i);
    float b = vhash(i + vec2(1.0, 0.0));
    float c = vhash(i + vec2(0.0, 1.0));
    float d = vhash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float vfbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      s += a * vnoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return s;
  }
`

/** Rotated gradient fBm for broad ground/cover fields. Unlike value noise,
 * lattice points do not become flat, square landscape-sized colour patches.
 */
export const GLSL_LAND_NOISE = /* glsl */ `
  vec2 landGradient(vec2 p) {
    vec2 g = vec2(vhash(p + 17.3), vhash(p + 91.7)) * 2.0 - 1.0;
    return g * inversesqrt(max(dot(g,g), 0.0001));
  }
  float landNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f*f*f*(f*(f*6.0-15.0)+10.0);
    float a=dot(landGradient(i),f);
    float b=dot(landGradient(i+vec2(1.0,0.0)),f-vec2(1.0,0.0));
    float c=dot(landGradient(i+vec2(0.0,1.0)),f-vec2(0.0,1.0));
    float d=dot(landGradient(i+vec2(1.0)),f-vec2(1.0));
    return clamp(0.5+mix(mix(a,b,u.x),mix(c,d,u.x),u.y)*0.85,0.0,1.0);
  }
  float landFbm(vec2 p) {
    mat2 r=mat2(0.8,-0.6,0.6,0.8);
    float a=landNoise(p);
    float b=landNoise(r*p*2.07+vec2(17.3,41.7));
    float c=landNoise(r*r*p*4.31+vec2(63.7,11.2));
    return a*0.57+b*0.29+c*0.14;
  }
`
