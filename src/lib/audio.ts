/** UI cues plus a scene-driven hybrid recorded/procedural volcano soundscape. */
import { EruptionAudioEngine } from './eruptionAudio'
import { loadVolcanoRecordings } from './volcanoRecordings'
import type { VolcanoSoundState } from './volcanoSound'
import { WeatherAudioEngine, type WeatherSoundState, type ThunderSound } from './weatherAudio'
import { loadWeatherRecordings } from './weatherRecordings'


let ctx: AudioContext | null = null
let master: GainNode | null = null
let medium: BiquadFilterNode | null = null
let hydrophone: { current:GainNode; gas:GainNode; sources:AudioBufferSourceNode[] } | null=null
let lastDepth=-1, lastGas=-1
let bubbleRecording:AudioBuffer|undefined
let surfaceSteam: {source:AudioBufferSourceNode; gain:GainNode; level:number} | null=null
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

function loop(c:AudioContext,buffer:AudioBuffer,destination:AudioNode){
  const source=c.createBufferSource()
  source.buffer=buffer
  source.loop=true
  source.connect(destination)
  source.start()
  return source
}

function makeHydrophone(c:AudioContext,output:GainNode) {
  const current=c.createGain(), gas=c.createGain()
  current.gain.value=gas.gain.value=0
  current.connect(output)
  gas.connect(output)
  const low=c.createBiquadFilter()
  low.type='lowpass'
  low.frequency.value=148
  low.connect(current)
  const sources=[loop(c,makeNoise(c),low)]
  if(bubbleRecording) sources.push(loop(c,bubbleRecording,gas))
  return {current,gas,sources}
}

function steamNoise(c:AudioContext){
  if (!steamBuffer) {
    steamBuffer = c.createBuffer(1, Math.round(c.sampleRate * 2.5), c.sampleRate)
    const data = steamBuffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.8
  }
  return steamBuffer
}

// A continuous vent has no repeated attack or pressure-release sweep.
// Smooth over individual arrivals and crossfade into the underwater mix.
function updateSurfaceSteam(level:number){
  if(!ctx || !master || level===(surfaceSteam?.level??0)) return
  if(!surfaceSteam){
    const filter=ctx.createBiquadFilter()
    filter.type='bandpass'
    filter.frequency.value=1550
    filter.Q.value=.65
    const gain=ctx.createGain()
    gain.gain.value=0
    filter.connect(gain).connect(master)
    surfaceSteam={source:loop(ctx,steamNoise(ctx),filter),gain,level:0}
  }
  const smoothing=level>surfaceSteam.level ? .24 : .55
  surfaceSteam.gain.gain.setTargetAtTime(level,ctx.currentTime,smoothing)
  surfaceSteam.level=level
}

function updateMedium(state:VolcanoSoundState){
  if(!ctx || !master || !medium) return
  const depth=Math.round(state.diveDepth??0), gas=Math.round((state.bubbles??0)*16)/16
  const wet=Math.min(1,depth/3)
  const arrivals=state.surfaceBubbles??0
  updateSurfaceSteam(arrivals>.001 ? (1-wet)*.075*Math.sqrt(arrivals)/(1+state.distance/3500) : 0)
  if(lastDepth===depth && lastGas===gas) return
  lastDepth=depth
  lastGas=gas
  if(wet && !hydrophone) hydrophone=makeHydrophone(ctx,master)
  const now=ctx.currentTime
  const cutoff=960-480*Math.min(1,depth/500)
  medium.frequency.setTargetAtTime(20000*(1-wet)+cutoff*wet,now,.085)
  hydrophone?.current.gain.setTargetAtTime(wet*.21,now,.18)
  hydrophone?.gas.gain.setTargetAtTime(wet*gas*.88,now,.17)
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
      medium=ctx.createBiquadFilter()
      medium.type='lowpass'
      medium.frequency.value=20000
      medium.Q.value=-3
      medium.connect(master)
      engine = new EruptionAudioEngine(ctx, medium)
      weatherEngine = new WeatherAudioEngine(ctx, medium)
      const currentWeather = weatherEngine
      void loadWeatherRecordings(ctx).then(recordings => {
        if (weatherEngine === currentWeather) currentWeather.setRecordings(recordings)
      }).catch(error => console.warn('[weather audio] Recordings unavailable', error))
      const currentEngine = engine
      // Fetch/decode once after opt-in, never from the render loop. No delayed
      // blast replay if loading finishes after the visual opening.
      void loadVolcanoRecordings(ctx).then(recordings => {
        if (engine !== currentEngine || !ctx) return
        engine.setRecordings(recordings)
        bubbleRecording=recordings.bubbles
        if(hydrophone && bubbleRecording) hydrophone.sources.push(loop(ctx,bubbleRecording,hydrophone.gas))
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
    if (latest) { updateMedium(latest); engine?.update(latest) }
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
  if (audioReady()) { updateMedium(state); engine?.update(state) }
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
  updateSurfaceSteam(0)
  engine?.reset()
}

export function disposeAudio() {
  if (typeof window !== 'undefined') window.clearTimeout(suspendTimer)
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibilityChanged)
  engine?.dispose()
  engine = null
  weatherEngine?.dispose()
  weatherEngine = null
  hydrophone?.sources.forEach(source=>source.stop())
  hydrophone=null
  bubbleRecording=undefined
  surfaceSteam?.source.stop()
  surfaceSteam=null
  medium?.disconnect()
  medium=null
  lastDepth=lastGas=-1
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
export function steamRelease(strength=1) {
  if (!audioReady() || !ctx) return
  const source = ctx.createBufferSource()
  source.buffer = steamNoise(ctx)
  source.playbackRate.value = 0.96 + Math.random() * 0.08
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.Q.value = 0.65
  const now = ctx.currentTime
  filter.frequency.setValueAtTime(2200 + Math.random() * 400, now)
  filter.frequency.exponentialRampToValueAtTime(900 + Math.random() * 200, now + 2)
  source.connect(filter)
  envelope(filter, 0.14*strength, 0.018, 1.2, 1)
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
