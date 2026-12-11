import { seamlessRecording } from './volcanoRecordings'

export interface WeatherRecordings {
  rain?: AudioBuffer
  blizzard?: AudioBuffer
  coldWind?: AudioBuffer
  thunder?: AudioBuffer[]
}

/** Vendored CC0 field recordings. Missing files remain silent, never synthetic. */
export async function loadWeatherRecordings(context: BaseAudioContext): Promise<WeatherRecordings> {
  if (typeof context.decodeAudioData !== 'function') return {}
  const load = async (name: string) => {
    const response = await fetch(`${import.meta.env.BASE_URL}assets/audio/weather-${name}.ogg`, {
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error(`Weather recording: ${response.status}`)
    return context.decodeAudioData(await response.arrayBuffer())
  }
  const [rain, blizzard, coldWind, ...thunder] = await Promise.allSettled([
    load('rain'), load('blizzard'), load('cold-wind'), load('thunder-1'), load('thunder-2'),
  ])
  return {
    rain: rain.status === 'fulfilled' ? seamlessRecording(context, rain.value) : undefined,
    blizzard: blizzard.status === 'fulfilled' ? seamlessRecording(context, blizzard.value) : undefined,
    coldWind: coldWind.status === 'fulfilled' ? seamlessRecording(context, coldWind.value) : undefined,
    thunder: thunder.flatMap(result => result.status === 'fulfilled' ? [result.value] : []),
  }
}
