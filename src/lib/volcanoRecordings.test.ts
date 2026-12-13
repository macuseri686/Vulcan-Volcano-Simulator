import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadVolcanoRecordings, seamlessRecording } from './volcanoRecordings'

function buffer(length = 1000) {
  const data = Float32Array.from({ length }, (_, i) => Math.sin(i * 0.031) * 0.5)
  return { length, sampleRate: 100, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer
}
function context() {
  return {
    decodeAudioData: vi.fn(async () => buffer()),
    createBuffer: (_channels: number, length: number) => {
      const data = new Float32Array(length)
      return { length, sampleRate: 100, numberOfChannels: 1, getChannelData: () => data }
    },
  } as unknown as BaseAudioContext
}
afterEach(() => vi.unstubAllGlobals())

describe('licensed volcano recordings', () => {
  it('loads local assets and tolerates a missing recording independently', async () => {
    const fetcher = vi.fn(async (url: string) => ({
      ok: /ambience|rumble|roar|rift-|underwater-bubbles/.test(url), status: 404,
      arrayBuffer: async () => new ArrayBuffer(4),
    }))
    vi.stubGlobal('fetch', fetcher)
    const loaded = await loadVolcanoRecordings(context())
    expect(loaded.blast).toBeUndefined()
    expect(loaded.ambience).toBeDefined()
    expect(loaded.rumble).toBeDefined()
    expect(loaded.roar).toBeDefined()
    expect(loaded.impact).toBeUndefined()
    expect(loaded.rockfalls).toBeDefined()
    expect(loaded.fountains).toBeDefined()
    expect(loaded.fracture).toBeDefined()
    expect(loaded.bubbles).toBeDefined()
    expect(fetcher).toHaveBeenCalledTimes(9)
    expect(fetcher.mock.calls.every(([url]) => url.startsWith('/assets/audio/'))).toBe(true)
  })
  it('falls back to synthesis on network or decoding failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    const loaded = await loadVolcanoRecordings(context())
    expect(loaded.blast).toBeUndefined()
    expect(loaded.impact).toBeUndefined()
    expect(loaded.ambience).toBeUndefined()
    expect(loaded.rumble).toBeUndefined()
    expect(loaded.roar).toBeUndefined()
  })
  it('crossfades the loop seam without changing the middle of the recording', () => {
    const input = buffer(), output = seamlessRecording(context(), input)
    expect(output.length).toBe(850)
    const data = output.getChannelData(0)
    expect(data[0]).toBe(input.getChannelData(0)[850])
    expect(data[400]).toBe(input.getChannelData(0)[400])
    expect(Math.abs(data[0] - data[data.length - 1])).toBeLessThan(0.02)
    expect(data.every(Number.isFinite)).toBe(true)
  })
})
