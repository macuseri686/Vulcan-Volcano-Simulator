import type { WeatherKind } from '../sim/lighting'
import { clamp, mulberry32 } from './noise'
import type { WeatherRecordings } from './weatherRecordings'

export interface WeatherSoundState { kind: WeatherKind; wind: number }
export interface ThunderSound { distance: number; pan: number }

export function weatherMix(state: WeatherSoundState, _time = 0) {
  const wind = clamp(state.wind / 40, .35, 1.3)
  // Preserve the gusts and patter in the recording itself; no synthetic wah,
  // oscillators, noise beds or periodic envelope layered over the ambience.
  return {
    rain: state.kind === 'storm' ? .72 : 0,
    wind: (state.kind === 'snow' ? .85 : state.kind === 'storm' ? .14 : 0) * (.6 + wind * .4),
  }
}

export function thunderDelay(distance: number) { return clamp(distance / 343, 0, 30) }
interface Bed { source: AudioBufferSourceNode; gain: GainNode }
interface Voice { cleanup(): void }

/** Recorded weather only. Loops fade smoothly; thunder retains its recorded
 * dynamics and is delayed/panned to match the visual lightning strike. */
export class WeatherAudioEngine {
  private rain: Bed | null = null
  private wind: Bed | null = null
  private coldWind: Bed | null = null
  private readonly voices = new Set<Voice>()
  private readonly random = mulberry32(72019)
  private recordings: WeatherRecordings = {}
  private latest: WeatherSoundState = { kind: 'clear', wind: 20 }
  private lastUpdate = -Infinity
  private active = false
  private disposed = false

  constructor(private context: BaseAudioContext, private destination: AudioNode) {}

  setRecordings(recordings: WeatherRecordings) {
    if (this.disposed) return
    this.recordings = recordings
    const bed = (buffer: AudioBuffer): Bed => {
      const source = this.context.createBufferSource(), gain = this.context.createGain()
      source.buffer = buffer
      source.loop = true
      gain.gain.value = 0
      source.connect(gain).connect(this.destination)
      source.start()
      return { source, gain }
    }
    if (!this.rain && recordings.rain) this.rain = bed(recordings.rain)
    if (!this.wind && recordings.blizzard) this.wind = bed(recordings.blizzard)
    if (!this.coldWind && recordings.coldWind) this.coldWind = bed(recordings.coldWind)
    this.lastUpdate = -Infinity
    if (this.active) this.update(this.latest)
  }

  update(state: WeatherSoundState) {
    if (this.disposed) return
    if (this.latest.kind !== state.kind) {
      if (state.kind !== 'storm') this.clearThunder()
      this.lastUpdate = -Infinity
    }
    this.latest = state
    this.active = true
    const now = this.context.currentTime
    if (now - this.lastUpdate < .08) return
    this.lastUpdate = now
    const mix = weatherMix(state)
    this.rain?.gain.gain.setTargetAtTime(mix.rain, now, .6)
    // The chime-like recording is retained on disk but no longer played.
    // Snowstorm uses the separately recorded, higher-pitched blizzard bed.
    this.wind?.gain.gain.setTargetAtTime(0, now, .8)
    this.coldWind?.gain.gain.setTargetAtTime(mix.wind, now, .8)
  }

  thunder(event: ThunderSound) {
    const clips = this.recordings.thunder
    if (this.disposed || !this.active || this.latest.kind !== 'storm' || !clips?.length) return
    if (this.voices.size >= 3) this.voices.values().next().value?.cleanup()
    const buffer = clips[Math.floor(this.random() * clips.length)]
    const now = this.context.currentTime, start = now + thunderDelay(event.distance)
    const duration = buffer.length / buffer.sampleRate
    const source = this.context.createBufferSource(), gain = this.context.createGain()
    const filter = this.context.createBiquadFilter(), pan = this.context.createStereoPanner()
    source.buffer = buffer
    filter.type = 'lowpass'
    filter.frequency.value = Math.max(1800, 14000 / (1 + event.distance / 4500))
    filter.Q.value = .5
    pan.pan.value = clamp(event.pan, -1, 1)
    const level = .9 / (1 + event.distance / 12000)
    gain.gain.setValueAtTime(0, now)
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(level, start + .01)
    gain.gain.setValueAtTime(level, start + Math.max(.01, duration - .2))
    gain.gain.linearRampToValueAtTime(0, start + duration)
    source.connect(filter).connect(gain).connect(pan).connect(this.destination)
    let closed = false
    const voice: Voice = { cleanup: () => {
      if (closed) return
      closed = true
      source.onended = null
      try { source.stop() } catch { /* already ended */ }
      for (const node of [source, filter, gain, pan]) node.disconnect()
      this.voices.delete(voice)
    } }
    this.voices.add(voice)
    source.onended = voice.cleanup
    source.start(start)
    source.stop(start + duration)
  }

  private clearThunder() { for (const voice of [...this.voices]) voice.cleanup() }
  debug() {
    return { kind: this.latest.kind, thunderVoices: this.voices.size,
      rain: !!this.rain, blizzard: !!this.coldWind, thunderClips: this.recordings.thunder?.length ?? 0 }
  }
  reset() {
    this.clearThunder()
    this.active = false
    this.lastUpdate = -Infinity
    for (const bed of [this.rain, this.wind, this.coldWind]) if (bed) {
      bed.gain.gain.cancelScheduledValues(this.context.currentTime)
      bed.gain.gain.setValueAtTime(0, this.context.currentTime)
    }
  }
  dispose() {
    if (this.disposed) return
    this.reset()
    this.disposed = true
    for (const bed of [this.rain, this.wind, this.coldWind]) if (bed) {
      try { bed.source.stop() } catch { /* already stopped */ }
      bed.source.disconnect()
      bed.gain.disconnect()
    }
  }
}
