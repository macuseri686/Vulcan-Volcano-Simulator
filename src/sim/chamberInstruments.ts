import type { Params, VolcanoKind } from './data'
import type { Phase } from './store'
import { clamp, smoothstep } from '../lib/noise'
import { FORMATION_EVENTS, formationReservoir } from './formation'

export interface ChamberActivity {
  kind?: VolcanoKind
  /** Actual feed/front advance and visible heat, normalized to 0..1. */
  discharge?: number
  heat?: number
  burst?: number
  collapse?: number
  eruptionSeconds?: number
  /** Age is measured from openBlast(), never the button/camera approach. */
  blastAge?: number
  blastStrength?: number
  leverAge?: number
}

/** Illustrative chamber readings driven by the same events/flows as the scene.
 * Temperature is chamber magma, not the much colder skin of a lava ribbon.
 */
function chamberTarget(params: Params, phase: Phase, progress: number, heat = 0.45, activity: ChamberActivity = {}) {
  const p = clamp(progress, 0, 1)
  const discharge = clamp(activity.discharge ?? 0, 0, 1)
  const hot = clamp(activity.heat ?? 0, 0, 1)
  if (phase === 'idle') return { pressure: 0, temperature: 20 }
  if (phase === 'forming') {
    let charge = 0
    for (const e of activity.kind ? FORMATION_EVENTS[activity.kind] : []) {
      // Pressurize ahead of the *same* event that opens a vent in formation.
      if (p >= e.start - 0.045 && p < e.start) charge = Math.max(charge, smoothstep(e.start - 0.045, e.start, p))
    }
    const burst = clamp(activity.burst ?? 0, 0, 1)
    const collapse = clamp(activity.collapse ?? 0, 0, 1)
    const fill = activity.kind === 'caldera' ? formationReservoir('caldera', p) : smoothstep(0.01, 0.14, p)
    return {
      pressure: clamp(params.pressure * fill * Math.max(0.12,
        0.65 + p * 0.35 + charge * 0.25 - discharge * 0.3 - burst * 0.42 - collapse * 0.3), 0, 300),
      temperature: clamp(20 + (params.temperature - 20) * (activity.kind === 'caldera' ? 1 : smoothstep(0, 0.18, p)) +
        hot * 65 - burst * 75 - collapse * 45, 20, 1500),
    }
  }
  if (phase === 'erupting') {
    const age = Math.max(0, activity.blastAge ?? Infinity)
    const strength = clamp(activity.blastStrength ?? 0, 0, 1.4)
    const kick = strength * Math.exp(-age / 0.22)
    const release = strength * (1 - Math.exp(-age / 0.16)) * Math.exp(-age / 5)
    const seconds = activity.eruptionSeconds ?? 0
    const approach = seconds < 0 ? smoothstep(-2.4, 0, seconds) * 0.12 : 0
    return {
      pressure: clamp(params.pressure * (1 - smoothstep(0, 0.85, p) * 0.74) *
        (1 + approach + kick * 0.32 - release * 0.5 - discharge * 0.18), 0, 300),
      temperature: clamp(params.temperature - smoothstep(0.42, 1, p) * 140 +
        hot * 30 + discharge * 40 - release * 85, 20, 1500),
    }
  }
  if (phase === 'aftermath') {
    const hot = clamp(heat / 0.45, 0, 1)
    return { pressure: params.pressure * 0.26 * hot, temperature: Math.max(20, params.temperature - 140 - (1 - hot) * 300) }
  }
  return { pressure: params.pressure, temperature: params.temperature }
}

/** Brief console actuation impulse, distinct from the later volcanic blast. */
export function chamberInstruments(params: Params, phase: Phase, progress: number, heat = 0.45, activity: ChamberActivity = {}) {
  const reading = chamberTarget(params, phase, progress, heat, activity)
  const age = activity.leverAge ?? Infinity
  if ((phase === 'forming' || phase === 'erupting') && age >= 0 && age < 1) {
    const impulse = smoothstep(0, 0.055, age) * (1 - smoothstep(0.14, 0.95, age))
    reading.pressure = clamp(reading.pressure + impulse * 110, 0, 300)
  }
  return reading
}

/** Gauge inertia: pressure reacts sharply, the thermal probe responds slower.
 * Updated at simulation cadence, independent of the UI telemetry publish rate.
 */
export class ChamberInstrumentResponse {
  pressure = 0
  temperature = 20

  reset() { this.pressure = 0; this.temperature = 20 }

  step(target: { pressure: number; temperature: number }, dt: number, phase: Phase) {
    if (phase === 'idle') { this.reset(); return this }
    const elapsed = clamp(dt, 0, 0.1)
    this.pressure += (target.pressure - this.pressure) * (1 - Math.exp(-elapsed / 0.1))
    this.temperature += (target.temperature - this.temperature) * (1 - Math.exp(-elapsed / 0.65))
    return this
  }
}
