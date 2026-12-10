import type { Params } from './data'
import type { Phase } from './store'
import { clamp, smoothstep } from '../lib/noise'

/** Illustrative chamber readings, tied to growth/discharge and actual cooling. */
export function chamberInstruments(params: Params, phase: Phase, progress: number, heat = 0.45) {
  const p = clamp(progress, 0, 1)
  if (phase === 'idle') return { pressure: 0, temperature: 20 }
  if (phase === 'forming') return {
    pressure: params.pressure * smoothstep(0.08, 1, p),
    temperature: 20 + (params.temperature - 20) * smoothstep(0, 0.8, p),
  }
  if (phase === 'erupting') return {
    pressure: params.pressure * (1 - smoothstep(0, 0.85, p) * 0.74),
    temperature: params.temperature - smoothstep(0.42, 1, p) * 140,
  }
  if (phase === 'aftermath') {
    const hot = clamp(heat / 0.45, 0, 1)
    return { pressure: params.pressure * 0.26 * hot, temperature: Math.max(20, params.temperature - 140 - (1 - hot) * 300) }
  }
  return { pressure: params.pressure, temperature: params.temperature }
}
