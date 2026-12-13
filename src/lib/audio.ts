/** UI cues plus a scene-driven hybrid recorded/procedural volcano soundscape. */
import { EruptionAudioEngine } from './eruptionAudio'
import { loadVolcanoRecordings } from './volcanoRecordings'
import type { VolcanoSoundState } from './volcanoSound'
import { WeatherAudioEngine, type WeatherSoundState, type ThunderSound } from './weatherAudio'
import { loadWeatherRecordings } from './weatherRecordings'


let ctx: AudioContext | null = null
let master: GainNode | null = null
let engine: EruptionAudioEngine | null = null
let weatherEngine: WeatherAudioEngine | null = null
let latestWeather: WeatherSoundState | null = null
let enabled = false
let noiseBuffer: AudioBuffer | null = null
let steamBuffer: AudioBuffer | null = null
let latest: VolcanoSoundState | null = null
let suspendTimer = 0

function makeNoise(c: AudioContext) {
  if (noiseBuffer) return noiseBuffer
  const buffer = c.createBuffer(1, c.sampleRate * 3, c.sampleRate)
  const data = buffer.getChannelData(0)
  let last = 0
  for (let i = 0; i < data.length; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02
    data[i] = last * 3.2
  }
  return (noiseBuffer = buffer)
}

function visibilityChanged() {
  if (!ctx || !master) return
  if (document.hidden) {
    engine?.reset()
    weatherEngine?.reset()
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.025)
    window.clearTimeout(suspendTimer)
    suspendTimer = window.setTimeout(() => { if (ctx?.state === 'running') void ctx.suspend() }, 120)
  } else setAudioEnabled(enabled)
}

export async function enableAudio(): Promise<boolean> {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext || (window as any).webkitAudioContext
      if (!Ctor) return false
      ctx = new Ctor({ latencyHint: 'interactive' })
      master = ctx.createGain()
      master.gain.value = 0
      // DC/subsonic removal, gentle bus compression and a bounded soft ceiling.
      const highpass = ctx.createBiquadFilter()
      highpass.type = 'highpass'
      highpass.frequency.value = 22
      const compressor = ctx.createDynamicsCompressor()
      // Leave the pressure front room to hit; the former fast 8:1 bus
      // compression flattened the explosion into the continuous noise bed.
      compressor.threshold.value = -12
      compressor.knee.value = 12
      compressor.ratio.value = 4
      compressor.attack.value = 0.015
      compressor.release.value = 0.4
      const limiter = ctx.createWaveShaper()
      const curve = new Float32Array(2048)
      for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / (curve.length - 1) * 2 - 1) * 1.2) * 0.95
      limiter.curve = curve
      limiter.oversample = '2x'
      master.connect(highpass).connect(compressor).connect(limiter).connect(ctx.destination)
      engine = new EruptionAudioEngine(ctx, master)
      weatherEngine = new WeatherAudioEngine(ctx, master)
      const currentWeather = weatherEngine
      void loadWeatherRecordings(ctx).then(recordings => {
        if (weatherEngine === currentWeather) currentWeather.setRecordings(recordings)
      }).catch(error => console.warn('[weather audio] Recordings unavailable', error))
      const currentEngine = engine
      // Fetch/decode once after opt-in, never from the render loop. No delayed
      // blast replay if loading finishes after the visual opening.
      void loadVolcanoRecordings(ctx).then(recordings => {
        if (engine === currentEngine) engine.setRecordings(recordings)
      }).catch(() => {})
      document.addEventListener('visibilitychange', visibilityChanged)
    }
    if (ctx.state === 'suspended') await ctx.resume()
    setAudioEnabled(true)
    return true
  } catch (error) {
    console.warn('[audio] Could not unlock Web Audio', error)
    disposeAudio()
    return false
  }
}

export function setAudioEnabled(on: boolean) {
  enabled = on
  if (!ctx || !master) return
  window.clearTimeout(suspendTimer)
  const audible = on && !document.hidden
  const now = ctx.currentTime
  const level = master.gain.value
  master.gain.cancelScheduledValues(now)
  master.gain.setValueAtTime(level, now)
  master.gain.linearRampToValueAtTime(audible ? 0.55 : 0, now + 0.25)
  if (audible) {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    if (latest) engine?.update(latest)
    if (latestWeather) weatherEngine?.update(latestWeather)
  } else {
    engine?.reset()
    weatherEngine?.reset()
    suspendTimer = window.setTimeout(() => {
      if (ctx?.state === 'running' && (!enabled || document.hidden)) void ctx.suspend()
    }, 300)
  }
}

export function audioReady() {
  return enabled && ctx?.state === 'running' && !document.hidden
}

export function updateVolcanoAudio(state: VolcanoSoundState) {
  // Retain the current scene even while muted; enabling mid-eruption must not
  // replay its opening explosion or inherit another specimen's voice.
  latest = state
  if (audioReady()) engine?.update(state)
}

export function openingBlast(state: VolcanoSoundState, weight = 1) {
  if (audioReady()) engine?.blast(state, weight)
}

export function fractureSound(distance:number,pan:number,strength:number) {
  if (audioReady()) engine?.fracture(distance,pan,strength)
}

export function updateWeatherAudio(state: WeatherSoundState) {
  latestWeather = state
  if (audioReady()) weatherEngine?.update(state)
}

export function weatherThunder(event: ThunderSound) {
  // A lightning strike missed while muted/hidden is never replayed on resume.
  if (audioReady()) weatherEngine?.thunder(event)
}

export function resetVolcanoAudio() {
  latest = null
  engine?.reset()
}

export function disposeAudio() {
  if (typeof window !== 'undefined') window.clearTimeout(suspendTimer)
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibilityChanged)
  engine?.dispose()
  engine = null
  weatherEngine?.dispose()
  weatherEngine = null
  latestWeather = null
  master?.disconnect()
  master = null
  if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
  ctx = null
  noiseBuffer = null
  steamBuffer = null
  latest = null
  enabled = false
}

function envelope(node: AudioNode, level: number, attack = 0.002, decay = 0.12, hold = 0) {
  if (!ctx || !master) return
  const gain = ctx.createGain(), now = ctx.currentTime
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, level), now + attack)
  if (hold > 0) gain.gain.setValueAtTime(Math.max(0.0001, level), now + attack + hold)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + attack + hold + decay)
  node.connect(gain).connect(master)
  window.setTimeout(() => gain.disconnect(), (attack + hold + decay + 0.1) * 1000)
}

export function click(strength = 1) {
  if (!audioReady() || !ctx) return
  const source = ctx.createOscillator()
  source.type = 'triangle'
  source.frequency.setValueAtTime(1150, ctx.currentTime)
  source.frequency.exponentialRampToValueAtTime(620, ctx.currentTime + 0.045)
  envelope(source, 0.04 * strength, 0.001, 0.06)
  source.start()
  source.stop(ctx.currentTime + 0.09)
}

export function tick() {
  if (!audioReady() || !ctx) return
  const source = ctx.createBufferSource()
  source.buffer = makeNoise(ctx)
  const highpass = ctx.createBiquadFilter()
  highpass.type = 'highpass'
  highpass.frequency.value = 2200
  source.connect(highpass)
  envelope(highpass, 0.025, 0.001, 0.03)
  source.start()
  source.stop(ctx.currentTime + 0.06)
}

export function thunk() {
  if (!audioReady() || !ctx) return
  const source = ctx.createOscillator()
  source.type = 'sine'
  source.frequency.setValueAtTime(150, ctx.currentTime)
  source.frequency.exponentialRampToValueAtTime(52, ctx.currentTime + 0.16)
  envelope(source, 0.15, 0.003, 0.22)
  source.start()
  source.stop(ctx.currentTime + 0.3)
  tick()
}

/** Short pneumatic release from the console, never queued or replayed. */
export function steamRelease() {
  if (!audioReady() || !ctx) return
  if (!steamBuffer) {
    steamBuffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 2.5), ctx.sampleRate)
    const data = steamBuffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.8
  }
  const source = ctx.createBufferSource()
  source.buffer = steamBuffer
  source.playbackRate.value = 0.96 + Math.random() * 0.08
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.Q.value = 0.65
  const now = ctx.currentTime
  filter.frequency.setValueAtTime(2200 + Math.random() * 400, now)
  filter.frequency.exponentialRampToValueAtTime(900 + Math.random() * 200, now + 2)
  source.connect(filter)
  envelope(filter, 0.14, 0.018, 1.2, 1)
  source.onended = () => { source.disconnect(); filter.disconnect() }
  source.start(now)
  source.stop(now + 2.35)
}

export function relay() {
  if (!audioReady() || !ctx) return
  const source = ctx.createOscillator()
  source.type = 'square'
  source.frequency.value = 240
  envelope(source, 0.03, 0.001, 0.03)
  source.start()
  source.stop(ctx.currentTime + 0.05)
}
