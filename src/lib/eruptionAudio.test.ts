import { describe, expect, it } from 'vitest'
import { EruptionAudioEngine, eruptionModulation, eruptionNoise, eruptionPressure } from './eruptionAudio'
import type { VolcanoSoundState } from './volcanoSound'
import { ruptureEnd } from '../sim/fissure'
import { FORMATION_SECONDS } from '../sim/timing'

class Param {
  value = 0
  events: { kind: string; value: number; time: number }[] = []
  setValueAtTime(v: number, time: number) { this.value = v; this.events.push({ kind: 'set', value: v, time }); return this }
  linearRampToValueAtTime(v: number, time: number) { this.value = v; this.events.push({ kind: 'linear', value: v, time }); return this }
  exponentialRampToValueAtTime(v: number, time: number) { this.value = v; this.events.push({ kind: 'exponential', value: v, time }); return this }
  setTargetAtTime(v: number, time: number) { this.value = v; this.events.push({ kind: 'target', value: v, time }); return this }
  cancelScheduledValues() { return this }
}
class Node {
  gain = new Param()
  frequency = new Param()
  Q = new Param()
  pan = new Param()
  playbackRate = new Param()
  type = ''
  buffer: unknown
  loop = false
  stopped = false
  disconnected = false
  stopTime = 0
  startTime = 0
  onended: (() => void) | null = null
  connect(node: Node) { return node }
  disconnect() { this.disconnected = true }
  start(time = 0) { this.startTime = time }
  stop(time = 0) { this.stopped = true; this.stopTime = time }
}
function audioContext() {
  const nodes: Node[] = [], sources: Node[] = []
  const node = () => { const value = new Node(); nodes.push(value); return value }
  const context = {
    currentTime: 0, sampleRate: 4000,
    createBuffer: (channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return { length, sampleRate, numberOfChannels: channels, getChannelData: (i: number) => data[i] }
    },
    createGain: node, createBiquadFilter: node, createStereoPanner: node,
    createBufferSource: () => { const source = node(); sources.push(source); return source },
  }
  return { context, nodes, sources }
}
const state: VolcanoSoundState = {
  kind: 'strato', style: 'Plinian', phase: 'erupting', time: 20, progress: 0.5,
  intensity: 0.9, pressure: 160, lavaRate: 9, steam: 0.3, ash: 0.8,
  lava: 0.8, lahar: 0.65, waterContact: 0.2, distance: 6000, pan: 0,
}

describe('layered eruption synthesis', () => {
  it('sustains the earthquake through the last settling branch, then fades it',()=>{
    const {context}=audioContext()
    const engine=new EruptionAudioEngine(context as unknown as BaseAudioContext,new Node() as unknown as AudioNode)
    const recording=context.createBuffer(1,8000,4000) as AudioBuffer
    engine.setRecordings({rumble:recording,rockfalls:recording,fountains:recording})
    const beds=engine as unknown as {recordedRumble:{gain:Node};beds:Map<string,{gain:Node}>}
    const levelAt=(progress:number)=>{
      context.currentTime=progress*FORMATION_SECONDS
      engine.update({...state,kind:'fissure',style:'Hawaiian',phase:'forming',time:context.currentTime,progress})
      return beds.recordedRumble.gain.gain.value
    }
    expect(levelAt(0)).toBe(0)
    expect(levelAt(.22)).toBeGreaterThan(.5)
    expect(levelAt(ruptureEnd)).toBeGreaterThan(.5)
    expect(beds.beds.get('rumble')!.gain.gain.value).toBeGreaterThan(.1)
    expect(levelAt(ruptureEnd+.08)).toBe(0)
    engine.dispose()
  })
  it('uses field recordings for rock failure and only opens the fountain bed after rupture',()=>{
    const {context,sources}=audioContext()
    const engine=new EruptionAudioEngine(context as unknown as BaseAudioContext,new Node() as unknown as AudioNode)
    const rockfalls=context.createBuffer(1,8000,4000) as AudioBuffer
    const fountains=context.createBuffer(1,8000,4000) as AudioBuffer
    const fracture=context.createBuffer(1,1600,4000) as AudioBuffer
    engine.setRecordings({rockfalls,fountains,fracture})
    const forming={...state,kind:'fissure',style:'Hawaiian',phase:'forming',progress:.08} as const
    engine.update({...forming,progress:.005})
    const impacts=()=>sources.filter(s=>s.buffer===fracture)
    expect(impacts()).toHaveLength(0)
    context.currentTime=.2
    engine.update({...forming,progress:.015})
    const opening=impacts()
    expect(opening.length).toBeGreaterThan(1)
    expect(opening[0].startTime).toBeGreaterThan(context.currentTime)
    expect(opening.at(-1)!.startTime-opening[0].startTime).toBeGreaterThan(1)
    context.currentTime=.6
    engine.update(forming)
    expect(impacts()).toHaveLength(opening.length)
    const beds=engine as unknown as {rockfalls:{gain:Node};fountains:{gain:Node}}
    expect(beds.rockfalls.gain.gain.value).toBeGreaterThan(0)
    expect(beds.fountains.gain.gain.value).toBe(0)
    engine.fracture(1200,.3,.9)
    expect(sources.at(-1)?.buffer).toBe(fracture)
    context.currentTime=1
    engine.update({...forming,progress:.35})
    expect(beds.fountains.gain.gain.value).toBeGreaterThan(0)
    engine.dispose()
    expect(sources.every(source=>source.stopped)).toBe(true)
  })
  it('pans rupture impacts and schedules falling rubble after the crack',()=>{
    const {context,sources,nodes}=audioContext()
    const engine=new EruptionAudioEngine(context as unknown as BaseAudioContext,new Node() as unknown as AudioNode)
    const first=sources.length
    engine.fracture(1200,-.7,.9)
    const burst=sources.slice(first)
    expect(nodes.some(node=>node.pan.value===-.7)).toBe(true)
    expect(burst[0].startTime).toBe(context.currentTime)
    expect(burst.at(-1)!.startTime).toBeGreaterThan(context.currentTime+.3)
    engine.reset()
    expect(burst.every(source=>source.stopped)).toBe(true)
    engine.dispose()
  })
  it('gives the shield a held three-layer gas breakout rather than a barely audible click', () => {
    const { context, sources, nodes } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    engine.blast({ ...state, kind: 'shield', style: 'Hawaiian' })
    expect(engine.debug().transients).toBe(3)
    expect(sources.filter(source => !source.loop)).toHaveLength(1) // Pressure impulse; gas tails loop noise.
    expect(Math.max(...sources.map(source => source.stopTime))).toBeGreaterThan(4)
    expect(nodes.some(node => node.gain.events.some(event =>
      event.kind === 'set' && event.value > 0.25 && event.time > 0.4))).toBe(true)
    engine.dispose()
  })
  it('keeps catastrophic ground rumble below 90 Hz and restores other volcano playback', () => {
    const { context } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    const beds = (engine as unknown as { beds: Map<string, { filter: Node; source: Node; highpass: Node }> }).beds
    const rumble = beds.get('rumble')!
    for (let i = 0; i < 100; i++) {
      context.currentTime = i / 10
      engine.update({ ...state, time: 20 + i / 10 })
      expect(rumble.filter.frequency.value).toBeLessThanOrEqual(90)
      expect(rumble.filter.frequency.value).toBeGreaterThanOrEqual(60)
      expect(rumble.source.playbackRate.value).toBe(0.62)
      expect(rumble.highpass.frequency.value).toBe(22)
    }
    context.currentTime = 11
    engine.update({ ...state, kind: 'cinder', style: 'Strombolian' })
    expect(rumble.source.playbackRate.value).toBe(0.91)
    engine.dispose()
  })
  it('replaces the synthetic opening with the asset and preserves its internal dynamics', () => {
    const { context, nodes, sources } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    const impact = eruptionNoise(context as unknown as BaseAudioContext, 'pink', 5.6)
    engine.setRecordings({ impact })
    engine.blast(state)
    expect(engine.debug().transients).toBe(3)
    const source = sources.find(source => source.buffer === impact)!
    expect(source.loop).toBe(false)
    expect(source.startTime).toBe(0)
    expect(source.playbackRate.value).toBe(0.8)
    expect(source.stopTime).toBeGreaterThan(7)
    const impactGain = nodes.find(node => node.gain.events.some(event =>
      event.kind === 'set' && event.time > 6 && event.value > 0.5))!
    expect(impactGain).toBeDefined()
    expect(impactGain.gain.events.some(event => event.kind === 'exponential')).toBe(false)
    engine.dispose()
    expect(sources.every(source => source.stopped)).toBe(true)
  })
  it('layers licensed recordings only into catastrophic eruptions and silences them on reset', () => {
    const { context, nodes, sources } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    const blast = eruptionPressure(context as unknown as BaseAudioContext)
    const ambience = eruptionNoise(context as unknown as BaseAudioContext, 'brown', 2)
    engine.setRecordings({ blast, ambience })
    expect(engine.debug().transients).toBe(0) // Loading never replays an opening.
    engine.update(state)
    const recorded = (engine as unknown as { recordedBed: { gain: Node; source: Node } }).recordedBed
    expect(recorded.source.buffer).toBe(ambience)
    expect(recorded.gain.gain.value).toBeGreaterThan(0)
    engine.blast(state)
    expect(engine.debug().transients).toBe(12)
    expect(sources.some(source => source.buffer === blast && !source.loop)).toBe(true)
    context.currentTime = 1
    engine.update({ ...state, kind: 'shield', style: 'Hawaiian' })
    expect(recorded.gain.gain.value).toBe(0)
    engine.reset()
    expect(recorded.gain.gain.value).toBe(0)
    engine.dispose()
    expect(sources.every(source => source.stopped)).toBe(true)
    expect(nodes.every(node => node.disconnected)).toBe(true)
  })
  it('routes the recorded rumble bed into formation and eruption, muting the synthetic shell', () => {
    const { context } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    const privateEngine = engine as unknown as {
      recordedRumble: { gain: { gain: { value: number } } } | null
      recordedRoar: { gain: { gain: { value: number } } } | null
      beds: Map<string, { gain: { gain: { value: number } } }>
    }
    expect(privateEngine.recordedRumble).toBeNull()
    const roar = eruptionPressure(context as unknown as BaseAudioContext)
    engine.setRecordings({ rumble: eruptionPressure(context as unknown as BaseAudioContext), roar })
    expect(privateEngine.recordedRumble).not.toBeNull()
    engine.update({ ...state, phase: 'forming', progress: 0.5, lava: 0, intensity: 0 })
    expect(privateEngine.recordedRumble!.gain.gain.value).toBeGreaterThan(0)
    expect(privateEngine.recordedRoar!.gain.gain.value).toBe(0)
    expect(privateEngine.beds.get('rumble')!.gain.gain.value).toBe(0)
    context.currentTime = 1
    engine.update(state)
    // Eruption swaps to the distinct roar bed; the formation tremor rests.
    expect(privateEngine.recordedRoar!.gain.gain.value).toBeGreaterThan(0)
    expect(privateEngine.recordedRumble!.gain.gain.value).toBe(0)
    engine.reset()
    engine.dispose()
    expect(privateEngine.recordedRumble).toBeNull()
    expect(privateEngine.recordedRoar).toBeNull()
  })
  it('varies pressure and timbre irregularly while retaining a continuous bass floor', () => {
    const values = Array.from({ length: 240 }, (_, i) => eruptionModulation(i / 10, 37))
    const amplitudes = values.map(v => v.amplitude)
    expect(Math.min(...amplitudes)).toBeGreaterThan(0.45)
    expect(Math.max(...amplitudes) - Math.min(...amplitudes)).toBeGreaterThan(0.6)
    expect(Math.max(...values.map(v => v.cutoff)) - Math.min(...values.map(v => v.cutoff))).toBeGreaterThan(0.4)
    expect(eruptionModulation(5, 37)).not.toEqual(eruptionModulation(5, 41))
  })
  it('adds a finite, bipolar pressure impact rather than another noise whoosh', () => {
    const { context } = audioContext()
    const pressure = eruptionPressure(context as unknown as BaseAudioContext)
    const data = pressure.getChannelData(0)
    expect(pressure.numberOfChannels).toBe(1)
    expect(data.every(Number.isFinite)).toBe(true)
    expect(Math.max(...data)).toBeGreaterThan(0.8)
    expect(Math.min(...data)).toBeLessThan(-0.05)
    expect(Math.max(...data.map(Math.abs))).toBeLessThan(0.93)
    expect(Math.abs(data[data.length - 1])).toBe(0)
  })
  it('holds catastrophic blast energy before its long decay and keeps a broad eruption roar', () => {
    const { context, nodes, sources } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    engine.update(state)
    engine.blast(state)
    expect(Math.max(...sources.map(source => source.stopTime))).toBeGreaterThan(10)
    expect(sources.some(source => source.startTime === 0.075)).toBe(true)
    expect(sources.some(source => source.startTime === 0.24)).toBe(true)
    const held = nodes.filter(node => node.gain.events.some(event => event.kind === 'set' && event.value > 0.2 && event.time > 1.3))
    expect(held.length).toBeGreaterThanOrEqual(2)
    const beds = (engine as unknown as { beds: Map<string, { filter: Node; gain: Node }> }).beds
    const jet = beds.get('jet')!
    expect(jet.filter.type).toBe('lowpass')
    const roar = jet.gain.gain.value
    context.currentTime = 1
    engine.update({ ...state, kind: 'cinder', style: 'Strombolian' })
    expect(jet.filter.type).toBe('bandpass')
    expect(roar).toBeGreaterThan(jet.gain.gain.value * 5)
    engine.dispose()
  })
  it('creates decorrelated finite stereo noise with genuinely different spectra', () => {
    const { context } = audioContext()
    const white = eruptionNoise(context as unknown as BaseAudioContext, 'white', 1)
    const brown = eruptionNoise(context as unknown as BaseAudioContext, 'brown', 1)
    const deep = eruptionNoise(context as unknown as BaseAudioContext, 'deep', 1)
    const delta = (data: Float32Array) => data.reduce((sum, v, i) => sum + (i ? (v - data[i - 1]) ** 2 : 0), 0)
    expect(delta(brown.getChannelData(0))).toBeLessThan(delta(white.getChannelData(0)) * 0.2)
    expect(delta(deep.getChannelData(0))).toBeLessThan(delta(white.getChannelData(0)) * 0.2)
    expect(Array.from(white.getChannelData(0))).not.toEqual(Array.from(white.getChannelData(1)))
    for (const buffer of [white, brown, deep])
      for (let c = 0; c < 2; c++) {
        const data = buffer.getChannelData(c)
        expect(data.every(Number.isFinite)).toBe(true)
        expect(Math.max(...data.map(Math.abs))).toBeLessThanOrEqual(0.91)
      }
  })

  it('keeps six reusable beds, bounds transients and cleans up on dispose', () => {
    const { context, nodes, sources } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    engine.update(state)
    engine.blast(state)
    expect(engine.debug().layers).toBe(6)
    expect(engine.debug().transients).toBe(11)
    for (let i = 0; i < 20; i++) engine.blast(state)
    expect(engine.debug().transients).toBeLessThanOrEqual(32)
    context.currentTime = 1
    engine.update({ ...state, kind: 'submarine', style: 'Surtseyan' })
    expect(engine.debug().voice).toContain('submarine')
    engine.dispose()
    expect(engine.debug().layers).toBe(0)
    expect(engine.debug().transients).toBe(0)
    expect(sources.every(source => source.stopped)).toBe(true)
    expect(nodes.every(node => node.disconnected)).toBe(true)
  })

  it('does not cancel a new specimen opening when its first continuous update arrives', () => {
    const { context } = audioContext()
    const engine = new EruptionAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
    engine.blast(state)
    context.currentTime = 0.1
    engine.update(state)
    expect(engine.debug().transients).toBe(11)
    engine.reset()
    engine.dispose()
  })
})
