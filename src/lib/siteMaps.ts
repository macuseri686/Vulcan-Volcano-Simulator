import type { EnvironmentDef } from '../sim/data'
import { demHeightClamped, demTile } from '../sim/dem'
import { baseHeight } from '../sim/terrainMath'

/** Small, local survey charts. No map service, image downloads or render loop. */
export function makeSiteMap(env: EnvironmentDef) {
  const width = 40, height = 24, cell = 4
  const tile = demTile(env.id)
  const span = tile?.span ?? 48000
  const data = new Float32Array(width * height)
  let min = Infinity, max = -Infinity
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wx = (x / (width - 1) - 0.5) * span
      const wz = (y / (height - 1) - 0.5) * span * height / width
      const value = demHeightClamped(env.id, wx, wz) ?? baseHeight(env, wx, wz, 4600)
      data[y * width + x] = value
      min = Math.min(min, value); max = Math.max(max, value)
    }
  }
  const palette = env.id === 'glacier'
    ? ['#607b7a', '#7c9390', '#9baaa0', '#b8bfb0', '#cdd0bd', '#dedac7', '#efeadb']
    : ['#58634a', '#73784f', '#8d8c60', '#a5a075', '#b8ad84', '#cbbd96', '#dfcfaa']
  const paths = Array.from({ length: 8 }, () => '')
  const range = Math.max(1, max - min)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = data[y * width + x]
      const band = env.water && value < env.seaLevel ? 7 : Math.min(6, Math.floor((value - min) / range * 7))
      paths[band] += `M${x * cell} ${y * cell}h4v4h-4Z`
    }
  }
  let contours = ''
  const point = (x: number, y: number, a: number, b: number, level: number, dx: number, dy: number) => {
    const t = (level - a) / (b - a)
    return `${((x + dx * t + 0.5) * cell).toFixed(1)} ${((y + dy * t + 0.5) * cell).toFixed(1)}`
  }
  for (let band = 1; band <= 7; band++) {
    const level = min + range * band / 8
    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const a = data[y * width + x], b = data[y * width + x + 1]
        const c = data[(y + 1) * width + x + 1], d = data[(y + 1) * width + x]
        const intersections: string[] = []
        if ((a >= level) !== (b >= level)) intersections.push(point(x, y, a, b, level, 1, 0))
        if ((b >= level) !== (c >= level)) intersections.push(point(x + 1, y, b, c, level, 0, 1))
        if ((d >= level) !== (c >= level)) intersections.push(point(x, y + 1, d, c, level, 1, 0))
        if ((a >= level) !== (d >= level)) intersections.push(point(x, y, a, d, level, 0, 1))
        for (let i = 0; i + 1 < intersections.length; i += 2)
          contours += `M${intersections[i]}L${intersections[i + 1]}`
      }
    }
  }
  return {
    bands: paths.map((path, i) => ({ path, color: i === 7 ? '#426e79' : palette[i] })).filter(band => band.path),
    contours,
  }
}
