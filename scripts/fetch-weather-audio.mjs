// Public CC0 Freesound HQ previews. See public/assets/audio/CREDITS.md.
// Requires ffmpeg; run manually, never during application startup.
import { mkdtemp, writeFile, mkdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const directory = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'vulcan-weather-'))
await mkdir('public/assets/audio', { recursive: true })
const clips = [
  ['weather-rain', 'https://cdn.freesound.org/previews/717/717843_97550-hq.mp3', 0, 90, -22],
  ['weather-blizzard', 'https://cdn.freesound.org/previews/574/574565_97550-hq.mp3', 80, 60, -22],
  ['weather-cold-wind', 'https://cdn.freesound.org/previews/481/481148_2524442-hq.mp3', 0, 60, -22],
  ['volcano-rumble', 'https://cdn.freesound.org/previews/663/663040_1661766-hq.mp3', 240, 90, -20],
  ['volcano-roar', 'https://cdn.freesound.org/previews/674/674729_5828667-hq.mp3', 0, 21.7, -18],
  ['weather-thunder-1', 'https://cdn.freesound.org/previews/683/683421_14670263-hq.mp3', 0, 6.715, -18],
  ['weather-thunder-2', 'https://cdn.freesound.org/previews/744/744723_10934718-hq.mp3', 1.8, 16, -18],
]
for (const [name, url, start, duration, loudness] of clips) {
  if (await stat(`public/assets/audio/${name}.ogg`).then(() => true, () => false)) {
    console.log(`Already present: ${name}.ogg`)
    continue
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(300000) })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  const input = join(directory, `${name}.mp3`)
  await writeFile(input, new Uint8Array(await response.arrayBuffer()))
  const filters = [`loudnorm=I=${loudness}:TP=-2:LRA=18`]
  if (name.includes('thunder')) filters.push('afade=t=in:d=0.005', `afade=t=out:st=${duration - .2}:d=0.2`)
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-ss', String(start), '-i', input, '-t', String(duration),
    '-af', filters.join(','), '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '5',
    `public/assets/audio/${name}.ogg`], { stdio: 'inherit' })
  console.log(`Saved ${name}.ogg`)
}
