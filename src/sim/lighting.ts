import { clamp, smoothstep } from '../lib/noise'

export type WeatherKind = 'clear' | 'fog' | 'snow' | 'storm'

export function solarLighting(hour: number) {
  const h = ((Number.isFinite(hour) ? hour : 12) % 24 + 24) % 24
  const elevation = Math.sin((h - 6) / 24 * Math.PI * 2) * 48
  const daylight = smoothstep(-6, 8, elevation)
  const twilight = smoothstep(-12, -1, elevation)
  const warmth = smoothstep(-4, 0, elevation) * (1 - smoothstep(0, 4, elevation)) + (1 - smoothstep(4, 18, elevation)) * smoothstep(-10, -4, elevation)
  const sunVisibility = smoothstep(-1.3, .2, elevation)
  return { hour: h, elevation, daylight, twilight, warmth, sunVisibility, azimuth: h * 15 }
}

/** Visible thermal output, not total IR radiation. Normalized at 1140 °C. */
export function lavaRadiance(heat: number, temperature = 1140) {
  const celsius = 500 + clamp(heat, 0, 1.4) * (temperature - 500)
  const visible = smoothstep(650, 1150, celsius)
  return { celsius, power: visible ** 3, warmth: smoothstep(800, 1200, celsius) }
}

export const WEATHER: Record<WeatherKind, { cover: number; density: number; precipitation: number }> = {
  clear: { cover: .5, density: 0, precipitation: 0 },
  fog: { cover: .37, density: .00013, precipitation: 0 },
  snow: { cover: .28, density: .000075, precipitation: 1 },
  storm: { cover: .22, density: .00005, precipitation: 1 },
}
