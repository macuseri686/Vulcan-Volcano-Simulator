/**
 * VULCAN real-terrain fetcher.
 *
 * Downloads 1 arc-second SRTM tiles from AWS's public elevation tile store,
 * resamples a square window centred on each land site, and writes a compact
 * little-endian height field the renderer can upload as a texture.
 *
 * SRTM is public domain (NASA / USGS). The AWS tiles are the void-filled
 * SRTMGL1 product.
 *
 * Usage: npm run dem
 */
import { mkdir, writeFile, access, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'public', 'assets', 'dem')
const CACHE = join(ROOT, 'scripts', '.dem-cache')

const BASE = 'https://s3.amazonaws.com/elevation-tiles-prod/skadi'

/**
 * Each entry is a real place that suits the site. The volcano itself is still
 * built procedurally; the DEM only supplies the ground it stands on and the
 * ranges behind it.
 */
const SITES = [
  { id: 'mountain', lat: 46.78, lon: -121.83, span: 70000 }, // Nisqually valley, Rainier
  { id: 'rift', lat: -0.90, lon: 36.30, span: 70000 }, // southern Naivasha basin, Kenya Rift
  { id: 'coast', lat: 19.28, lon: -155.32, span: 70000 }, // south coast, Hawaiʻi Island
  { id: 'glacier', lat: 63.15, lon: -150.95, span: 70000 }, // Alaska Range, Denali
  { id: 'basin', lat: 37.68, lon: -118.87, span: 70000 }, // Long Valley caldera
  { id: 'fault', lat: 35.9, lon: -120.43, span: 70000 }, // Parkfield, San Andreas
]

const N = 1536
const OFFSET = 1000 // stored value = height(m) + OFFSET
const DEG = Math.PI / 180
const M_PER_DEG_LAT = 111132
const M_PER_DEG_LON = 111320

async function exists(p) {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

function tileName(lat, lon) {
  const la = Math.floor(lat)
  const lo = Math.floor(lon)
  const ns = la < 0 ? 'S' : 'N'
  const ew = lo < 0 ? 'W' : 'E'
  const pad = (v) => String(Math.abs(v)).padStart(3, '0').slice(-3)
  const latStr = String(Math.abs(la)).padStart(2, '0')
  const lonStr = String(Math.abs(lo)).padStart(3, '0')
  return {
    name: `${ns}${latStr}${ew}${lonStr}`,
    dir: `${ns}${latStr}`,
    url: `${BASE}/${ns}${latStr}/${ns}${latStr}${ew}${lonStr}.hgt.gz`,
  }
}

async function loadTile(lat, lon) {
  const { name, url } = tileName(lat, lon)
  const dest = join(CACHE, `${name}.hgt`)
  if (!(await exists(dest))) {
    const gz = join(CACHE, `${name}.hgt.gz`)
    if (!(await exists(gz))) {
      console.log(`  ↓ ${name}`)
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${res.status} ${url}`)
      const buf = Buffer.from(await res.arrayBuffer())
      await writeFile(gz, buf)
    }
    console.log(`  · inflate ${name}`)
    const raw = gunzipSync(await readFile(gz))
    await writeFile(dest, raw)
  }
  const raw = await readFile(dest)
  const n = Math.round(Math.sqrt(raw.length / 2))
  if (n * n * 2 !== raw.length) throw new Error(`bad tile size ${name}: ${raw.length}`)
  const data = new Int16Array(n * n)
  for (let i = 0; i < data.length; i++) data[i] = raw.readInt16BE(i * 2)
  voidFill(data, n)
  return { n, data, lat: Math.floor(lat), lon: Math.floor(lon) }
}

/**
 * Replace SRTM voids (-32768) with a local valid average. The tiles are
 * already void-filled upstream, so this only catches stray holes.
 */
function voidFill(data, n) {
  const bad = []
  for (let i = 0; i < data.length; i++) if (data[i] === -32768) bad.push(i)
  if (!bad.length) return
  for (const i of bad) {
    const x = i % n
    const y = (i / n) | 0
    let sum = 0
    let count = 0
    for (let r = 1; r <= 12 && count === 0; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue
          const v = data[yy * n + xx]
          if (v !== -32768) {
            sum += v
            count++
          }
        }
      }
    }
    data[i] = count ? Math.round(sum / count) : 0
  }
}

/** Bilinear sample of a stitched global grid, clamped at tile edges. */
function sampleGlobal(tiles, lat, lon) {
  const la = Math.floor(lat)
  const lo = Math.floor(lon)
  const key = `${la},${lo}`
  const t = tiles.get(key)
  if (!t) return 0
  const { n, data, lat: lat0, lon: lon0 } = t
  const fx = (lon - lon0) * (n - 1)
  const fy = (lat0 + 1 - lat) * (n - 1)
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const at = (x, y) => data[Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))]
  const a = at(x0, y0)
  const b = at(x0 + 1, y0)
  const c = at(x0, y0 + 1)
  const d = at(x0 + 1, y0 + 1)
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}

async function run() {
  await mkdir(OUT, { recursive: true })
  await mkdir(CACHE, { recursive: true })

  const only = process.argv.slice(2)
  const sites = only.length ? SITES.filter((s) => only.includes(s.id)) : SITES

  for (const site of sites) {
    const latSpan = site.span / M_PER_DEG_LAT
    const lonSpan = site.span / (M_PER_DEG_LON * Math.cos(site.lat * DEG))
    const latMin = site.lat - latSpan / 2
    const latMax = site.lat + latSpan / 2
    const lonMin = site.lon - lonSpan / 2
    const lonMax = site.lon + lonSpan / 2

    const tiles = new Map()
    for (let la = Math.floor(latMin); la <= Math.floor(latMax); la++) {
      for (let lo = Math.floor(lonMin); lo <= Math.floor(lonMax); lo++) {
        const t = await loadTile(la, lo)
        tiles.set(`${la},${lo}`, t)
      }
    }

    console.log(`  ⛰  resample ${site.id} (${tiles.size} tiles)`)
    const heights = new Uint16Array(N * N)
    let min = Infinity
    let max = -Infinity
    const cosLat = Math.cos(site.lat * DEG)
    for (let j = 0; j < N; j++) {
      const wz = ((j + 0.5) / N - 0.5) * site.span
      const lat = site.lat - wz / M_PER_DEG_LAT
      for (let i = 0; i < N; i++) {
        const wx = ((i + 0.5) / N - 0.5) * site.span
        const lon = site.lon + wx / (M_PER_DEG_LON * cosLat)
        const h = sampleGlobal(tiles, lat, lon)
        if (h < min) min = h
        if (h > max) max = h
        heights[j * N + i] = Math.max(0, Math.min(65535, Math.round(h) + OFFSET))
      }
    }

    // Little-endian output regardless of the host's native byte order.
    const buf = Buffer.alloc(N * N * 2)
    for (let i = 0; i < heights.length; i++) buf.writeUInt16LE(heights[i], i * 2)
    await writeFile(join(OUT, `${site.id}.bin`), buf)
    await writeFile(
      join(OUT, `${site.id}.json`),
      JSON.stringify(
        {
          id: site.id,
          width: N,
          height: N,
          span: site.span,
          offset: OFFSET,
          min,
          max,
          site: { lat: site.lat, lon: site.lon },
          source: 'SRTMGL1 (NASA/USGS, public domain)',
        },
        null,
        2,
      ) + '\n',
    )
    const size = (await stat(join(OUT, `${site.id}.bin`))).size
    console.log(
      `  ✓ ${site.id}: ${(size / 1e6).toFixed(1)} MB, ${min.toFixed(0)}..${max.toFixed(0)} m`,
    )
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
