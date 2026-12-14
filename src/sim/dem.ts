import { shoreDistances } from './shoreField'
import { smoothstep } from '../lib/noise'

/**
 * Real-terrain registry.
 *
 * The DEM loader fills this at start-up. `baseHeight` can then sample it
 * synchronously while the terrain mesh is being built, which keeps the whole
 * world construction path free of async plumbing.
 */

export interface DemTile {
  width: number
  height: number
  /** Full width of the sampled square in metres. */
  span: number
  /** Stored value = height(m) + offset. */
  offset: number
  data: Uint16Array
  min: number
  max: number
}

interface DemDetail {
  id: string
  fine: Int16Array
  broad: Int16Array
}

let detail: DemDetail | null = null
let coastal: { tile: DemTile; sea: number; distance: Float32Array } | null = null

const REG = new Map<string, DemTile>()

export const DEM_IDS = ['mountain', 'rift', 'coast', 'glacier', 'basin', 'fault'] as const

/** Centre the Naivasha survey on the gorge east of the old hillside site.
 * The offsets are exact pixels in both SRTM (36,30) and WorldCover (24,20).
 * Crop symmetrically around that point so texture and CPU coordinates agree. */
export function surveyWindow<T extends {width:number; height:number; span:number; data:Uint16Array|Uint8Array}>(id:string,tile:T):T {
  if ((id!=='rift' && id!=='fault') || tile.span!==70000) return tile
  // UCERF3 section 32 crosses 35.9°N at -120.454075°, 2.17 km west
  // of the original Parkfield centre. Use whole cells on both rasters.
  const dx=tile.width*(id==='fault' ? -32 : 24)/1024
  const dz=id==='fault' ? 0 : tile.height*20/1024
  const margin=Math.max(Math.abs(dx),Math.abs(dz))
  const n=tile.width-2*margin
  const data=tile.data.slice(0,n*n)
  for (let row=0;row<n;row++) {
    const start=(row+margin+dz)*tile.width+margin+dx
    data.set(tile.data.subarray(start,start+n),row*n)
  }
  return {...tile,width:n,height:n,span:tile.span*n/tile.width,data}
}

export function registerDem(id: string, tile: DemTile) {
  REG.set(id, tile)
}

export function hasDem(id: string) {
  return REG.has(id)
}

export function demSpan(id: string) {
  return REG.get(id)?.span ?? 0
}

export function demTile(id: string) {
  return REG.get(id) ?? null
}

function sample(t: DemTile, x: number, z: number, clampToEdge: boolean) {
  const n = t.width
  let fx = (x / t.span + 0.5) * n - 0.5
  let fz = (z / t.span + 0.5) * n - 0.5
  if (clampToEdge) {
    fx = fx < 0 ? 0 : fx > n - 1 ? n - 1 : fx
    fz = fz < 0 ? 0 : fz > n - 1 ? n - 1 : fz
  } else if (fx < 0 || fz < 0 || fx > n - 1 || fz > n - 1) {
    return null
  }
  const x0 = Math.floor(fx)
  const z0 = Math.floor(fz)
  const x1 = Math.min(n - 1, x0 + 1)
  const z1 = Math.min(t.height - 1, z0 + 1)
  const tx = fx - x0
  const tz = fz - z0
  const d = t.data
  const w = t.width
  const a = d[z0 * w + x0]
  const b = d[z0 * w + x1]
  const c = d[z1 * w + x0]
  const e = d[z1 * w + x1]
  const top = a + (b - a) * tx
  const bot = c + (e - c) * tx
  return top + (bot - top) * tz - t.offset
}

/** Height in metres, or null when (x,z) falls outside the sampled square. */
export function demHeight(id: string, x: number, z: number): number | null {
  const t = REG.get(id)
  if (!t) return null
  return sample(t, x, z, false)
}

/** Height in metres, clamped to the square's edge when outside it. */
export function demHeightClamped(id: string, x: number, z: number): number | null {
  const t = REG.get(id)
  if (!t) return null
  return sample(t, x, z, true)
}

// Uniform cubic B-spline reconstruction for the steep scarp. Unlike bilinear
// interpolation this has continuous normals across the 45 m survey cells.
function cubic(a:number,b:number,c:number,d:number,t:number) {
  const u=1-t
  return (a*u*u*u+b*(4-6*t*t+3*t*t*t)+c*(4-6*u*u+3*u*u*u)+d*t*t*t)/6
}
export function valleyHeight(x:number,z:number) {
  const tile=REG.get('rift')
  if (!tile) return null
  const {width:n,span,data}=tile
  const u=(x/span+.5)*n-.5,v=(z/span+.5)*n-.5
  const i=Math.floor(u),j=Math.floor(v)
  if (i<1 || j<1 || i>=n-2 || j>=n-2) return sample(tile,x,z,true)
  const row=(k:number)=>cubic(data[k-1],data[k],data[k+1],data[k+2],u-i)
  const k=j*n+i
  return cubic(row(k-n),row(k),row(k+n),row(k+2*n),v-j)-tile.offset
}

/**
 * Reconstruct only the coastal transition from a smoothed signed contour.
 * Ocean DEM cells often jump from a 1m land plateau to -150m in one sample;
 * sharpening/subdividing that raster only reproduces its staircase.
 * This is an interpolated shore, not newly surveyed coastal geometry.
 */
export function coastalDemHeight(id: string, x: number, z: number, sea: number): number | null {
  const t = REG.get(id)
  if (!t) return null
  if (coastal?.tile !== t || coastal.sea !== sea) {
    const depth = new Float32Array(t.data.length)
    for (let i = 0; i < depth.length; i++) {
      const h = t.data[i] - t.offset - sea
      depth[i] = h > 0 ? -1 : 1
    }
    const spacing = t.span / t.width
    const distance = shoreDistances(depth, t.width, spacing)
    // Two separable passes round raster corners without shifting long,
    // straight coastlines. Smoothing the distance, not elevation, avoids
    // moving the shore inland toward steep offshore bathymetry.
    const rounded = boxBlur(boxBlur(distance, t.width, t.height, 2), t.width, t.height, 2)
    coastal = { tile: t, sea, distance: rounded }
  }
  const fx = Math.max(0, Math.min(t.width - 1, (x / t.span + .5) * t.width - .5))
  const fz = Math.max(0, Math.min(t.height - 1, (z / t.span + .5) * t.height - .5))
  const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz
  const nx = Math.min(t.width - 1, ix + 1), nz = Math.min(t.height - 1, iz + 1)
  const h = coastal.distance
  const d = (h[iz * t.width + ix] * (1 - tx) + h[iz * t.width + nx] * tx) * (1 - tz) +
    (h[nz * t.width + ix] * (1 - tx) + h[nz * t.width + nx] * tx) * tz
  const original = sample(t, x, z, true)!
  const extent = d < 0 ? 220 : 650
  const blend = 1 - smoothstep(extent * .45, extent, Math.abs(d))
  const slope = .045 + .275 * smoothstep(0, 350, d)
  return original + (sea - d * slope - original) * blend
}

function boxBlur(src: Float32Array, width: number, height: number, radius: number) {
  const tmp = new Float32Array(width * height)
  const out = new Float32Array(width * height)
  const inv = 1 / (radius * 2 + 1)
  for (let y = 0; y < height; y++) {
    const row = y * width
    let sum = 0
    for (let k = -radius; k <= radius; k++) {
      sum += src[row + Math.min(width - 1, Math.max(0, k))]
    }
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum * inv
      sum += src[row + Math.min(width - 1, x + radius + 1)] -
        src[row + Math.max(0, x - radius)]
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0
    for (let k = -radius; k <= radius; k++) {
      sum += tmp[Math.min(height - 1, Math.max(0, k)) * width + x]
    }
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum * inv
      sum += tmp[Math.min(height - 1, y + radius + 1) * width + x] -
        tmp[Math.max(0, y - radius) * width + x]
    }
  }
  return out
}

export function currentDemDetail() {
  return {detail, distance:coastal?.distance}
}

export function installDemDetail(id:string,sea:number,data:ReturnType<typeof currentDemDetail>) {
  detail=data.detail
  const tile=REG.get(id)
  coastal=tile && data.distance ? {tile,sea,distance:data.distance} : null
}

/**
 * A real DEM at ~45 m spacing reads as a soft clay model when the mesh is
 * finer than the survey. Precompute two unsharp layers so ridgelines and
 * gullies regain their surveyed sharpness without adding random noise or
 * changing where the landform is. Never keep more than one site in memory.
 */
export function prepareDemDetail(id: string) {
  if (detail?.id === id) return
  const t = REG.get(id)
  if (!t) {
    detail = null
    return
  }
  const count = t.width * t.height
  const heights = new Float32Array(count)
  for (let i = 0; i < count; i++) heights[i] = t.data[i] - t.offset
  const fine = boxBlur(heights, t.width, t.height, 2)
  const broad = boxBlur(heights, t.width, t.height, 7)
  const fineAnomaly = new Int16Array(count)
  const broadAnomaly = new Int16Array(count)
  for (let i = 0; i < count; i++) {
    const f = Math.round((heights[i] - fine[i]) * 4)
    const b = Math.round((heights[i] - broad[i]) * 4)
    fineAnomaly[i] = Math.max(-32768, Math.min(32767, f))
    broadAnomaly[i] = Math.max(-32768, Math.min(32767, b))
  }
  detail = { id, fine: fineAnomaly, broad: broadAnomaly }
}

function sampleAnomaly(t: DemTile, arr: Int16Array, x: number, z: number) {
  const n = t.width
  let fx = (x / t.span + 0.5) * n - 0.5
  let fz = (z / t.span + 0.5) * n - 0.5
  fx = fx < 0 ? 0 : fx > n - 1 ? n - 1 : fx
  fz = fz < 0 ? 0 : fz > n - 1 ? n - 1 : fz
  const x0 = Math.floor(fx)
  const z0 = Math.floor(fz)
  const x1 = Math.min(n - 1, x0 + 1)
  const z1 = Math.min(t.height - 1, z0 + 1)
  const tx = fx - x0
  const tz = fz - z0
  const w = t.width
  const a = arr[z0 * w + x0]
  const b = arr[z0 * w + x1]
  const c = arr[z1 * w + x0]
  const e = arr[z1 * w + x1]
  const top = a + (b - a) * tx
  const bot = c + (e - c) * tx
  return (top + (bot - top) * tz) / 4
}

/** Survey sharpening layers for the active site, in metres of relief. */
export function demDetail(id: string, x: number, z: number): { fine: number; broad: number } | null {
  const t = REG.get(id)
  if (!t) return null
  if (!detail || detail.id !== id) {
    // The hazard readout asks for the summit before the new site has been
    // surveyed. Only the four centre samples and their blur kernels matter.
    if (x!==0 || z!==0) return null
    const local=(radius:number)=>{
      const n=2*radius+1
      const anomaly=(i:number,j:number)=>{
        let sum=0
        for(let y=j-radius;y<=j+radius;y++) for(let x=i-radius;x<=i+radius;x++)
          sum+=t.data[Math.max(0,Math.min(t.height-1,y))*t.width+Math.max(0,Math.min(t.width-1,x))]
        return Math.round((t.data[j*t.width+i]-sum/(n*n))*4)/4
      }
      const lo=Math.floor((t.width-1)/2),hi=Math.floor(t.width/2)
      const top=Math.floor((t.height-1)/2),bottom=Math.floor(t.height/2)
      return (anomaly(lo,top)+anomaly(hi,top)+anomaly(lo,bottom)+anomaly(hi,bottom))/4
    }
    return {fine:local(2),broad:local(7)}
  }
  return {
    fine: sampleAnomaly(t, detail.fine, x, z),
    broad: sampleAnomaly(t, detail.broad, x, z),
  }
}

async function loadOne(id: string) {
  const base = `${import.meta.env.BASE_URL}assets/dem/${id}`
  const metaRes = await fetch(`${base}.json`)
  if (!metaRes.ok) throw new Error(`${metaRes.status} ${base}.json`)
  const meta = (await metaRes.json()) as {
    width: number
    height: number
    span: number
    offset: number
    min: number
    max: number
  }
  const binRes = await fetch(`${base}.bin`)
  if (!binRes.ok) throw new Error(`${binRes.status} ${base}.bin`)
  const buf = await binRes.arrayBuffer()
  const data = new Uint16Array(buf)
  registerDem(id, surveyWindow(id,{ ...meta, data }))
}

/**
 * Fetch every site. A missing tile is not fatal: that environment simply
 * falls back to the procedural landform.
 */
export async function loadDems(ids: readonly string[] = [...DEM_IDS,'columbia']) {
  await Promise.all(
    ids.map(async (id) => {
      try {
        await loadOne(id)
      } catch (err) {
        console.warn(`[dem] ${id} unavailable, using procedural terrain`, err)
      }
    }),
  )
}
