import { DEM_IDS, surveyWindow } from './dem'

export interface CoverTile {
  width: number
  height: number
  span: number
  data: Uint8Array
}

const tiles = new Map<string, CoverTile>()

export function coverVegetation(cover: number) {
  return cover === 10 || cover === 95 ? 0.78
    : cover === 20 ? 0.43 : cover === 30 || cover === 40 || cover === 90 ? 0.55 : 0
}

/** Full-resolution surface fractions, independent of radial mesh vertices. */
export function surfaceCoverPixels(data: Uint8Array) {
  const pixels = new Uint8Array(data.length * 4)
  for (let i = 0; i < data.length; i++) {
    pixels[i * 4] = data[i] === 10 || data[i] === 95 ? 255 : 0
    pixels[i * 4 + 1] = Math.round(coverVegetation(data[i]) * 255)
    pixels[i * 4 + 3] = 255
  }
  return pixels
}

export function getLandCoverTile(id: string): CoverTile | undefined {
  return tiles.get(id)
}

export function registerLandCover(id: string, tile: CoverTile) {
  tiles.set(id, tile)
}

/** ESA WorldCover class at a world position, or null outside a loaded tile. */
export function landCoverAt(id: string, x: number, z: number): number | null {
  const tile = tiles.get(id)
  if (!tile) return null
  const fx = x / tile.span + 0.5
  const fz = z / tile.span + 0.5
  if (fx < 0 || fx >= 1 || fz < 0 || fz >= 1) return null
  const value = tile.data[Math.floor(fz * tile.height) * tile.width + Math.floor(fx * tile.width)]
  return value || null
}

export function hasLandCover(id: string) {
  return tiles.has(id)
}

/** Interpolate vegetation fractions, never interpolate categorical class IDs. */
export function vegetationWeightAt(id: string, x: number, z: number): number | null {
  const tile = tiles.get(id)
  if (!tile) return null
  const u = x / tile.span + 0.5, v = z / tile.span + 0.5
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return null
  const fx = u * tile.width - 0.5, fz = v * tile.height - 0.5
  const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz
  const at = (a: number, b: number) => {
    const cover = tile.data[Math.max(0, Math.min(tile.height - 1, b)) * tile.width +
      Math.max(0, Math.min(tile.width - 1, a))]
    return coverVegetation(cover)
  }
  return (at(ix, iz) * (1 - tx) + at(ix + 1, iz) * tx) * (1 - tz) +
    (at(ix, iz + 1) * (1 - tx) + at(ix + 1, iz + 1) * tx) * tz
}

export async function loadLandCover() {
  await Promise.all(DEM_IDS.map(async (id) => {
    try {
      const base = `${import.meta.env.BASE_URL}assets/landcover/${id}`
      const [metaResponse, dataResponse] = await Promise.all([fetch(`${base}.json`), fetch(`${base}.bin`)])
      if (!metaResponse.ok || !dataResponse.ok) return
      const meta = await metaResponse.json() as Omit<CoverTile, 'data'>
      const data = new Uint8Array(await dataResponse.arrayBuffer())
      if (data.length !== meta.width * meta.height) return
      registerLandCover(id, surveyWindow(id,{ ...meta, data }))
    } catch (error) {
      console.warn(`[landcover] ${id} unavailable; using procedural cover`, error)
    }
  }))
}
