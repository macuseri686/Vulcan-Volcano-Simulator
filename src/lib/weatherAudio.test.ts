import { describe, expect, it } from 'vitest'
import { WeatherAudioEngine, weatherMix, thunderDelay } from './weatherAudio'

// The engine must never fall back to another recording or synthesize
// a bed in place of the selected licensed asset.
describe('recorded weather selection', () => {
  it('does not replace a missing blizzard recording with another bed', () => {
    const { engine, sources } = fixture()
    engine.setRecordings({})
    engine.update({ kind: 'snow', wind: 40 })
    expect(sources.filter(s => s.loop)).toHaveLength(0)
    expect(engine.debug().blizzard).toBe(false)
    engine.dispose()
  })
})

class Param {
  value = 0
  setValueAtTime(v: number) { this.value = v }
  setTargetAtTime(v: number) { this.value = v }
  linearRampToValueAtTime(v: number) { this.value = v }
  exponentialRampToValueAtTime(v: number) { this.value = v }
  cancelScheduledValues() {}
}
class Node {
  gain = new Param(); frequency = new Param(); Q = new Param()
  pan = new Param(); playbackRate = new Param()
  loop = false; stopped = false; disconnected = false
  startTime = 0; stopTime = 0
  onended: (() => void) | null = null
  connect(node: Node) { return node }
  disconnect() { this.disconnected = true }
  start(time = 0) { this.startTime = time }
  stop(time = 0) { this.stopped = true; this.stopTime = time }
}
function fixture() {
  const sources: Node[] = [], nodes: Node[] = []
  const node = () => { const n = new Node(); nodes.push(n); return n }
  const context = {
    currentTime: 0, sampleRate: 4000,
    createBuffer: (channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return { length, sampleRate, getChannelData: (i: number) => data[i] }
    },
    createGain: node, createBiquadFilter: node, createStereoPanner: node,
    createBufferSource: () => { const n = node(); sources.push(n); return n },
  }
  const engine = new WeatherAudioEngine(context as unknown as BaseAudioContext, new Node() as unknown as AudioNode)
  return { engine, context, sources, nodes }
}

describe('weather synthesis', () => {
  it('distinguishes rain from blizzard wind, with smooth changing gusts', () => {
    const rain = weatherMix({ kind: 'storm', wind: 30 }, 0)
    const snow = weatherMix({ kind: 'snow', wind: 30 }, 0)
    expect(rain.rain).toBeGreaterThan(snow.rain * 3)
    expect(snow.wind).toBeGreaterThan(rain.wind * 2)
    expect(weatherMix({ kind: 'snow', wind: 80 }, 4).wind).toBeGreaterThan(snow.wind)
    expect(weatherMix({ kind: 'clear', wind: 30 }, 0).rain).toBe(0)
    expect(weatherMix({ kind: 'clear', wind: 30 }, 0).wind).toBe(0)
  })
  it('delays and pans thunder by the visual strike location', () => {
    expect(thunderDelay(3430)).toBe(10)
    const { engine, sources, nodes } = fixture()
    engine.setRecordings({ thunder: [{ length: 1000, sampleRate: 100, numberOfChannels: 1 } as AudioBuffer] })
    engine.update({ kind: 'storm', wind: 30 })
    engine.thunder({ distance: 3430, pan: -.6 })
    const transients = sources.filter(s => !s.loop)
    expect(transients).toHaveLength(1)
    expect(transients.every(s => s.startTime === 10)).toBe(true)
    expect(nodes.some(n => n.pan.value === -.6)).toBe(true)
    expect(engine.debug().thunderVoices).toBe(1)
    engine.dispose()
  })
  it('bounds pending thunder and cancels it on weather changes, reset and disposal', () => {
    const { engine, context, sources, nodes } = fixture()
    engine.setRecordings({ thunder: [{ length: 1000, sampleRate: 100, numberOfChannels: 1 } as AudioBuffer] })
    engine.update({ kind: 'storm', wind: 30 })
    for (let i = 0; i < 8; i++) engine.thunder({ distance: 1000, pan: 0 })
    expect(engine.debug().thunderVoices).toBe(3)
    context.currentTime = 1
    engine.update({ kind: 'snow', wind: 40 })
    expect(engine.debug().thunderVoices).toBe(0)
    engine.thunder({ distance: 1000, pan: 0 })
    expect(engine.debug().thunderVoices).toBe(0)
    engine.reset()
    expect(nodes.filter(n => !n.disconnected).every(n => n.gain.value === 0)).toBe(true)
    engine.dispose()
    expect(sources.every(s => s.stopped && s.disconnected)).toBe(true)
  })
})
