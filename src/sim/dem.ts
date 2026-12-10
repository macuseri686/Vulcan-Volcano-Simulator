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

const REG = new Map<string, DemTile>()

export const DEM_IDS = ['mountain', 'rift', 'coast', 'glacier', 'basin', 'fault'] as const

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
  if (!detail || detail.id !== id) return null
  const t = REG.get(id)
  if (!t) return null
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
  registerDem(id, { ...meta, data })
}

/**
 * Fetch every site. A missing tile is not fatal: that environment simply
 * falls back to the procedural landform.
 */
export async function loadDems(ids: readonly string[] = DEM_IDS) {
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
