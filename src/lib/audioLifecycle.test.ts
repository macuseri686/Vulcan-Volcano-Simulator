import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VolcanoSoundState } from './volcanoSound'

const calls = vi.hoisted(() => ({
  update: vi.fn(), blast: vi.fn(), reset: vi.fn(), dispose: vi.fn(),
  weatherUpdate: vi.fn(), thunder: vi.fn(), weatherReset: vi.fn(), weatherDispose: vi.fn(),
  volcanoUpdate: vi.fn(), volcanoSetRecordings: vi.fn(),
  steamStart: vi.fn(),
}))
vi.mock('./weatherAudio', () => ({
  WeatherAudioEngine: class {
    update = calls.weatherUpdate
    thunder = calls.thunder
    reset = calls.weatherReset
    dispose = calls.weatherDispose
  },
}))
vi.mock('./eruptionAudio', () => ({
  EruptionAudioEngine: class {
    update = calls.volcanoUpdate
    blast = calls.blast
    reset = calls.reset
    dispose = calls.dispose
    setRecordings = calls.volcanoSetRecordings
  },
}))

class Parameter {
  value = 0
  cancelScheduledValues() {}
  setValueAtTime(v: number) { this.value = v }
  linearRampToValueAtTime(v: number) { this.value = v }
  setTargetAtTime(v: number) { this.value = v }
  exponentialRampToValueAtTime(v: number) { this.value = v }
}
class Node {
  gain = new Parameter()
  frequency = new Parameter()
  threshold = new Parameter()
  knee = new Parameter()
  ratio = new Parameter()
  attack = new Parameter()
  release = new Parameter()
  Q = new Parameter()
  connect(node: Node) { return node }
  disconnect() {}
}
class Context {
  filters: Node[] = []
  gains: Node[] = []
  state = 'suspended'
  currentTime = 0
  sampleRate = 8000
  destination = new Node()
  createGain() { const gain=new Node(); this.gains.push(gain); return gain }
  createBiquadFilter() { const filter=new Node(); this.filters.push(filter); return filter }
  createDynamicsCompressor() { return new Node() }
  createWaveShaper() { return new Node() }
  createBuffer(_channels: number, length: number) {
    const data = new Float32Array(length)
    return { length, getChannelData: () => data }
  }
  createBufferSource() { return Object.assign(new Node(), { playbackRate: new Parameter(), start: calls.steamStart, stop() {} }) }
  async resume() { this.state = 'running' }
  async suspend() { this.state = 'suspended' }
  async close() { this.state = 'closed' }
}
const state = { kind: 'strato', style: 'Plinian', phase: 'erupting' } as VolcanoSoundState
let created: Context

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('window', {
    AudioContext: class extends Context { constructor() { super(); created = this } },
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
  })
  vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
})
afterEach(async () => {
  const audio = await import('./audio')
  audio.disposeAudio()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('sound controls and lifecycle', () => {
  it('sustains steam across repeated arrivals and fades without restarting',async()=>{
    const audio=await import('./audio')
    await audio.enableAudio()
    const arrivals={...state,distance:800,surfaceBubbles:1}
    audio.updateVolcanoAudio({...arrivals,diveDepth:50})
    const submergedStarts=calls.steamStart.mock.calls.length
    audio.updateVolcanoAudio({...arrivals,surfaceBubbles:0})
    expect(calls.steamStart).toHaveBeenCalledTimes(submergedStarts)
    for(let i=0;i<10;i++){
      created.currentTime+=2.5
      audio.updateVolcanoAudio(arrivals)
    }
    const steam=created.gains.at(-1)!.gain
    const full=steam.value
    expect(full).toBeGreaterThan(0)
    audio.updateVolcanoAudio({...arrivals,surfaceBubbles:.25})
    expect(steam.value).toBeCloseTo(full*.5)
    audio.updateVolcanoAudio({...arrivals,diveDepth:10})
    expect(steam.value).toBe(0)
    audio.updateVolcanoAudio(arrivals)
    expect(steam.value).toBe(full)
    audio.resetVolcanoAudio()
    expect(steam.value).toBe(0)
    expect(calls.steamStart).toHaveBeenCalledTimes(submergedStarts+1)
  })
  it('muffles scene audio on a dive and restores it without restarting the hydrophone',async()=>{
    const audio=await import('./audio')
    await audio.enableAudio()
    audio.updateVolcanoAudio(state)
    const scene=created.filters.find(filter=>filter.frequency.value===20000)!
    const dive={...state,diveDepth:400,bubbles:.7}
    audio.updateVolcanoAudio(dive)
    expect(scene.frequency.value).toBeLessThan(1000)
    const starts=calls.steamStart.mock.calls.length
    expect(starts).toBeGreaterThan(0)
    audio.updateVolcanoAudio(state)
    expect(scene.frequency.value).toBe(20000)
    audio.updateVolcanoAudio(dive)
    expect(calls.steamStart).toHaveBeenCalledTimes(starts)
  })
  it('plays the steam cue only when audible and never replays a missed release', async () => {
    const audio = await import('./audio')
    audio.steamRelease()
    expect(calls.steamStart).not.toHaveBeenCalled()
    await audio.enableAudio()
    expect(calls.steamStart).not.toHaveBeenCalled()
    audio.steamRelease()
    expect(calls.steamStart).toHaveBeenCalledTimes(1)
    audio.setAudioEnabled(false)
    audio.steamRelease()
    expect(calls.steamStart).toHaveBeenCalledTimes(1)
    await audio.enableAudio()
    expect(calls.steamStart).toHaveBeenCalledTimes(1)
    Object.assign(document, { hidden: true })
    audio.steamRelease()
    expect(calls.steamStart).toHaveBeenCalledTimes(1)
  })
  it('stays silent until enabled and does not replay a missed opening blast', async () => {
    const audio = await import('./audio')
    audio.updateVolcanoAudio(state)
    audio.openingBlast(state)
    expect(calls.update).not.toHaveBeenCalled()
    expect(calls.blast).not.toHaveBeenCalled()
    expect(await audio.enableAudio()).toBe(true)
    expect(calls.volcanoUpdate).toHaveBeenCalledWith(state)
    expect(calls.blast).not.toHaveBeenCalled()
    audio.openingBlast(state)
    expect(calls.blast).toHaveBeenCalledTimes(1)
    audio.setAudioEnabled(false)
    await vi.advanceTimersByTimeAsync(310)
    expect(created.state).toBe('suspended')
    audio.updateVolcanoAudio({ ...state, kind: 'shield', style: 'Hawaiian' })
    audio.openingBlast(state)
    expect(calls.blast).toHaveBeenCalledTimes(1)
    expect(await audio.enableAudio()).toBe(true)
    expect(calls.volcanoUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'shield' }))
    audio.disposeAudio()
    expect(created.state).toBe('closed')
    expect(calls.dispose).toHaveBeenCalledTimes(1)
  })

  it('suspends hidden tabs and resumes only when sound remains enabled', async () => {
    const audio = await import('./audio')
    await audio.enableAudio()
    const handler = vi.mocked(document.addEventListener).mock.calls[0][1] as () => void
    Object.assign(document, { hidden: true })
    handler()
    await vi.advanceTimersByTimeAsync(130)
    expect(created.state).toBe('suspended')
    expect(audio.audioReady()).toBe(false)
    Object.assign(document, { hidden: false })
    handler()
    expect(created.state).toBe('running')
    audio.setAudioEnabled(false)
    handler()
    await vi.advanceTimersByTimeAsync(310)
    expect(created.state).toBe('suspended')
  })

  it('handles unsupported audio without enabling a phantom soundscape', async () => {
    Object.assign(window, { AudioContext: undefined })
    const audio = await import('./audio')
    expect(await audio.enableAudio()).toBe(false)
    expect(audio.audioReady()).toBe(false)
  })

  it('resumes the current weather but never replays missed thunder after mute', async () => {
    const audio = await import('./audio')
    const strike = { distance: 3430, pan: .4 }
    audio.updateWeatherAudio({ kind: 'storm', wind: 30 })
    audio.weatherThunder(strike)
    expect(calls.weatherUpdate).not.toHaveBeenCalled()
    expect(calls.thunder).not.toHaveBeenCalled()
    await audio.enableAudio()
    expect(calls.weatherUpdate).toHaveBeenLastCalledWith({ kind: 'storm', wind: 30 })
    expect(calls.thunder).not.toHaveBeenCalled()
    audio.weatherThunder(strike)
    expect(calls.thunder).toHaveBeenCalledTimes(1)
    audio.setAudioEnabled(false)
    expect(calls.weatherReset).toHaveBeenCalled()
    audio.weatherThunder(strike)
    audio.updateWeatherAudio({ kind: 'snow', wind: 40 })
    await audio.enableAudio()
    expect(calls.weatherUpdate).toHaveBeenLastCalledWith({ kind: 'snow', wind: 40 })
    expect(calls.thunder).toHaveBeenCalledTimes(1)
    audio.disposeAudio()
    expect(calls.weatherDispose).toHaveBeenCalledTimes(1)
  })
})
