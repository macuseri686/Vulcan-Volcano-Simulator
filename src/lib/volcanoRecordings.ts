export interface VolcanoRecordings {
  bubbles?: AudioBuffer
  rockfalls?: AudioBuffer
  fountains?: AudioBuffer
  fracture?: AudioBuffer
  impact?: AudioBuffer
  blast?: AudioBuffer
  ambience?: AudioBuffer
  /** Sustained tremor/rumble bed during formation, not a blast. */
  rumble?: AudioBuffer
  /** Ongoing eruption roar/rumble bed, distinct from the formation tremor. */
  roar?: AudioBuffer
}

/** Local, licensed assets only. Failure leaves the procedural engine intact. */
export async function loadVolcanoRecordings(context: BaseAudioContext): Promise<VolcanoRecordings> {
  if (typeof context.decodeAudioData !== 'function') return {}
  const load = async (name: string) => {
    const response = await fetch(`${import.meta.env.BASE_URL}assets/audio/${name}.ogg`, {
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error(`Audio asset: ${response.status}`)
    return context.decodeAudioData(await response.arrayBuffer())
  }
  const [blast, ambience, impact, rumble, roar, rockfalls, fountains, fracture, bubbles] = await Promise.allSettled([
    load('st-helens-blast'), load('volcano-ambience'), load('chunky-explosion'),
    load('volcano-rumble'), load('volcano-roar'),
    load('rift-rockfalls'), load('rift-fountains'), load('rift-break'),
    load('underwater-bubbles'),
  ])
  return {
    bubbles: bubbles.status==='fulfilled' ? seamlessRecording(context,bubbles.value) : undefined,
    rockfalls: rockfalls.status==='fulfilled' ? seamlessRecording(context,rockfalls.value,2) : undefined,
    fountains: fountains.status==='fulfilled' ? seamlessRecording(context,fountains.value,3) : undefined,
    fracture: fracture.status==='fulfilled' ? fracture.value : undefined,
    impact: impact.status === 'fulfilled' ? impact.value : undefined,
    blast: blast.status === 'fulfilled' ? blast.value : undefined,
    ambience: ambience.status === 'fulfilled' ? seamlessRecording(context, ambience.value) : undefined,
    // A longer crossfade hides the seam of a low-frequency tremor loop.
    rumble: rumble.status === 'fulfilled' ? seamlessRecording(context, rumble.value, 4) : undefined,
    roar: roar.status === 'fulfilled' ? seamlessRecording(context, roar.value, 4) : undefined,
  }
}

/** Overlap the end into the beginning; no hard seam or silent loop gap. */
export function seamlessRecording(context: BaseAudioContext, input: AudioBuffer, overlapSeconds = 1.5) {
  const overlap = Math.min(Math.floor(input.sampleRate * overlapSeconds), Math.floor(input.length / 4))
  const length = input.length - overlap
  const output = context.createBuffer(input.numberOfChannels, length, input.sampleRate)
  for (let c = 0; c < input.numberOfChannels; c++) {
    const source = input.getChannelData(c), target = output.getChannelData(c)
    target.set(source.subarray(0, length))
    for (let i = 0; i < overlap; i++) {
      const t = i / overlap
      target[i] = source[length + i] * (1 - t) + source[i] * t
    }
  }
  return output
}
