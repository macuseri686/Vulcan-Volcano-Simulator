/**
 * VULCAN asset fetcher.
 *
 * Pulls a small, pinned set of CC0 textures and HDRIs from Poly Haven and
 * vendors them into public/assets so the simulator runs offline afterwards.
 *
 * Usage: npm run assets
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, writeFile, access, readFile, copyFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'public', 'assets')

const TEXTURES = [
  ['rock', 'dark_rock'],
  ['basalt', 'aerial_rocks_02'],
  ['ash', 'ash_veneer'],
  ['snow', 'snow_02'],
  ['sand', 'sand_01'],
  ['grass', 'aerial_grass_rock'],
  ['forest', 'forrest_ground_01', 'forest_floor'],
  ['detail', 'aerial_rocks_04'],
]

const HDRIS = [
  ['day', 'kloofendal_48d_partly_cloudy_puresky'],
  ['crisp', 'syferfontein_18d_clear_puresky'],
  ['sunset', 'qwantani_sunset_puresky'],
  ['overcast', 'kloofendal_overcast_puresky'],
]

/**
 * Cooled lava/basalt is a different material from the aerial rock scans above:
 * it needs a dark volcanic albedo plus photogrammetry relief. ambientCG ships
 * the full PBR set, so the terrain shader can drive albedo, normal, roughness,
 * ambient occlusion and displacement from one surveyed patch.
 */
const AMBIENTCG_TEXTURES = [
  ['lava', 'Rock035'],
]

const RES = '1k'

async function exists(p) {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.json()
}

async function download(url, dest) {
  if (await exists(dest)) {
    const size = (await readFile(dest)).byteLength
    if (size > 1024) {
      console.log(`  · cached ${dest.replace(ROOT, '')}`)
      return dest
    }
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`  ! ${res.status} ${url}`)
  const buf = Buffer.from(await res.arrayBuffer())
  await mkdir(dirname(dest), { recursive: true })
  await writeFile(dest, buf)
  console.log(`  ✓ ${dest.replace(ROOT, '')} (${(buf.length / 1024).toFixed(0)} KB)`)
  return dest
}

function pickFile(files, keys, res) {
  for (const key of keys) {
    const node = files[key]
    if (!node) continue
    const atRes = node[res] || node['2k'] || node['1k']
    if (!atRes) continue
    const fmt = atRes.jpg || atRes.png || atRes.hdr
    if (fmt?.url) return { url: fmt.url, md5: fmt.md5 }
  }
  return null
}

const execFileAsync = promisify(execFile)
const CACHE = join(ROOT, 'scripts', '.asset-cache')

/** ambientCG ships one zip with the complete PBR set; extract the 1K JPGs. */
async function fetchAmbientCG(key, id) {
  const zip = join(CACHE, `${id}_1K-JPG.zip`)
  await download(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`, zip)
  const dir = await mkdtemp(join(tmpdir(), 'vulcan-material-'))
  try {
    await execFileAsync('unzip', ['-o', '-q', zip, '-d', dir])
    const files = await readdir(dir)
    const pick = (suffix) => files.find((name) => name.endsWith(suffix))
    const maps = {
      albedo: pick('_Color.jpg'),
      normal: pick('_NormalGL.jpg'),
      rough: pick('_Roughness.jpg'),
      ao: pick('_AmbientOcclusion.jpg'),
      height: pick('_Displacement.jpg'),
    }
    const entry = {}
    for (const [map, name] of Object.entries(maps)) {
      if (!name) continue
      const dest = join(OUT, 'tex', `${key}_${map}.jpg`)
      await copyFile(join(dir, name), dest)
      console.log(`  ✓ ${dest.replace(ROOT, '')}`)
      entry[map] = `/assets/tex/${key}_${map}.jpg`
    }
    return entry
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function main() {
  await mkdir(OUT, { recursive: true })
  const manifest = { textures: {}, hdri: {}, generated: new Date().toISOString() }

  console.log('\nVULCAN · fetching CC0 material library\n')

  for (const [key, id, filePrefix = key] of TEXTURES) {
    console.log(`${key}  ←  ${id}`)
    try {
      const files = await getJson(`https://api.polyhaven.com/files/${id}`)
      const maps = {
        albedo: pickFile(files, ['Diffuse'], RES),
        normal: pickFile(files, ['nor_gl'], RES),
        rough: pickFile(files, ['Rough', 'arm'], RES),
      }
      const entry = {}
      for (const [map, file] of Object.entries(maps)) {
        if (!file) continue
        const ext = file.url.includes('.png') ? 'png' : 'jpg'
        const dest = join(OUT, 'tex', `${filePrefix}_${map}.${ext}`)
        await download(file.url, dest)
        if (file.md5) {
          const sum = createHash('md5').update(await readFile(dest)).digest('hex')
          if (sum !== file.md5) console.warn(`  ! checksum mismatch for ${key}_${map}`)
        }
        entry[map] = `/assets/tex/${filePrefix}_${map}.${ext}`
      }
      manifest.textures[key] = entry
    } catch (err) {
      console.warn(`  ! skipped ${key}: ${err.message}`)
    }
  }

  for (const [key, id] of AMBIENTCG_TEXTURES) {
    console.log(`${key}  ←  ${id} (ambientCG)`)
    try {
      manifest.textures[key] = await fetchAmbientCG(key, id)
    } catch (err) {
      console.warn(`  ! skipped ${key}: ${err.message}`)
    }
  }

  for (const [key, id] of HDRIS) {
    console.log(`${key}  ←  ${id}`)
    try {
      const files = await getJson(`https://api.polyhaven.com/files/${id}`)
      const file = pickFile(files, ['hdri'], RES)
      if (!file) throw new Error('no hdri file')
      const dest = join(OUT, 'hdri', `${key}.hdr`)
      await download(file.url, dest)
      manifest.hdri[key] = `/assets/hdri/${key}.hdr`
    } catch (err) {
      console.warn(`  ! skipped ${key}: ${err.message}`)
    }
  }

  await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  console.log(`\nManifest written to public/assets/manifest.json`)
  console.log('All assets CC0 — see public/assets/CREDITS.md\n')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
