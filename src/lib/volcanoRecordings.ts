export interface VolcanoRecordings {
  impact?: AudioBuffer
  blast?: AudioBuffer
  ambience?: AudioBuffer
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
  const [blast, ambience, impact] = await Promise.allSettled([
    load('st-helens-blast'), load('volcano-ambience'), load('chunky-explosion'),
  ])
  return {
    impact: impact.status === 'fulfilled' ? impact.value : undefined,
    blast: blast.status === 'fulfilled' ? blast.value : undefined,
    ambience: ambience.status === 'fulfilled' ? seamlessRecording(context, ambience.value) : undefined,
  }
}

/** Overlap the end into the beginning; no hard seam or silent loop gap. */
export function seamlessRecording(context: BaseAudioContext, input: AudioBuffer) {
  const overlap = Math.min(Math.floor(input.sampleRate * 1.5), Math.floor(input.length / 4))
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
