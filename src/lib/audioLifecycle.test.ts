import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VolcanoSoundState } from './volcanoSound'

const calls = vi.hoisted(() => ({
  update: vi.fn(), blast: vi.fn(), reset: vi.fn(), dispose: vi.fn(),
}))
vi.mock('./eruptionAudio', () => ({
  EruptionAudioEngine: class {
    update = calls.update
    blast = calls.blast
    reset = calls.reset
    dispose = calls.dispose
  },
}))

class Parameter {
  value = 0
  cancelScheduledValues() {}
  setValueAtTime(v: number) { this.value = v }
  linearRampToValueAtTime(v: number) { this.value = v }
  setTargetAtTime(v: number) { this.value = v }
}
class Node {
  gain = new Parameter()
  frequency = new Parameter()
  threshold = new Parameter()
  knee = new Parameter()
  ratio = new Parameter()
  attack = new Parameter()
  release = new Parameter()
  connect(node: Node) { return node }
  disconnect() {}
}
class Context {
  state = 'suspended'
  currentTime = 0
  destination = new Node()
  createGain() { return new Node() }
  createBiquadFilter() { return new Node() }
  createDynamicsCompressor() { return new Node() }
  createWaveShaper() { return new Node() }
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
  it('stays silent until enabled and does not replay a missed opening blast', async () => {
    const audio = await import('./audio')
    audio.updateVolcanoAudio(state)
    audio.openingBlast(state)
    expect(calls.update).not.toHaveBeenCalled()
    expect(calls.blast).not.toHaveBeenCalled()
    expect(await audio.enableAudio()).toBe(true)
    expect(calls.update).toHaveBeenCalledWith(state)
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
    expect(calls.update).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'shield' }))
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
})
