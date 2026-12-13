import type { VolcanoKind } from '../sim/data'
import type { EruptionStyle } from '../sim/physics'
import type { Phase } from '../sim/store'
import { clamp, smoothstep } from './noise'
import { ventActivity } from '../sim/lavaPulse'

export type SoundLayer = 'rumble' | 'jet' | 'lava' | 'steam' | 'lahar' | 'grit'
export interface VolcanoSoundState {
  diveDepth?: number
  bubbles?: number
  surfaceBubbles?: number
  kind: VolcanoKind
  style: EruptionStyle
  phase: Phase
  time: number
  progress: number
  intensity: number
  pressure: number
  lavaRate: number
  steam: number
  ash: number
  lava: number
  lahar: number
  waterContact: number
  distance: number
  pan: number
}

export interface VolcanoVoice {
  levels: Record<SoundLayer, number>
  rumbleHz: number
  jetHz: number
  steamHz: number
  lowpass: number
  blast: number
  tail: number
  width: number
  character: 'sustained' | 'pulses' | 'collapse' | 'underwater' | 'wet'
  crackle: number
}

const voice = (
  levels: number[], rumbleHz: number, jetHz: number, steamHz: number, lowpass: number,
  blast: number, tail: number, width: number, character: VolcanoVoice['character'], crackle: number,
): VolcanoVoice => ({
  levels: { rumble: levels[0], jet: levels[1], lava: levels[2], steam: levels[3], lahar: levels[4], grit: levels[5] },
  rumbleHz, jetHz, steamHz, lowpass, blast, tail, width, character, crackle,
})

export const VOLCANO_VOICES: Record<VolcanoKind, VolcanoVoice> = {
  strato: voice([1.05, 1.15, 0.30, 0.35, 0.80, 0.42], 100, 950, 2300, 11000, 1.35, 10.0, 0.25, 'sustained', 0.28),
  shield: voice([0.65, 0.80, 0.92, 0.24, 0.35, 0.14], 85, 620, 2600, 13000, 0.90, 3.8, 0.35, 'sustained', 0.65),
  caldera: voice([1.15, 1.25, 0.23, 0.44, 0.92, 0.88], 80, 720, 2000, 8500, 1.45, 12.0, 0.65, 'sustained', 0.20),
  cinder: voice([0.35, 0.34, 0.48, 0.22, 0.40, 0.50], 110, 850, 2800, 12000, 0.65, 2.4, 0.25, 'pulses', 0.72),
  fissure: voice([0.40, 0.52, 0.96, 0.28, 0.32, 0.16], 90, 650, 2900, 12500, 0.28, 2.0, 0.95, 'sustained', 0.80),
  dome: voice([0.60, 0.22, 0.20, 0.42, 0.55, 1.00], 62, 310, 1900, 9500, 0.68, 4.8, 0.35, 'collapse', 0.55),
  submarine: voice([0.45, 0.30, 0.14, 0.95, 0.00, 0.16], 72, 200, 1050, 800, 0.40, 2.8, 0.55, 'underwater', 0.30),
  maar: voice([0.48, 0.20, 0.00, 1.00, 0.55, 0.55], 95, 900, 3400, 10000, 0.85, 3.2, 0.40, 'wet', 0.08),
}

export function eruptionVoice(kind: VolcanoKind, style: EruptionStyle): VolcanoVoice {
  const base = VOLCANO_VOICES[kind]
  const result = { ...base, levels: { ...base.levels } }
  if (style === 'Hawaiian') {
    result.levels.jet *= 0.80
    result.levels.lava *= 1.2
    result.blast *= kind === 'shield' ? 0.85 : 0.32
  } else if (style === 'Strombolian' || style === 'Vulcanian') {
    result.character = 'pulses'
    result.levels.jet *= 0.65
    result.tail *= 0.70
  } else if (style === 'Peléan') {
    result.character = 'collapse'
    result.levels.jet *= 0.55
    result.levels.grit = Math.max(0.80, result.levels.grit)
  } else if (style === 'Phreatic' || style === 'Surtseyan') {
    result.character = kind === 'submarine' ? 'underwater' : 'wet'
    result.levels.steam = Math.max(0.9, result.levels.steam)
    result.levels.lava *= style === 'Phreatic' ? 0 : 0.25
    result.crackle *= style === 'Phreatic' ? 0 : 0.3
    result.jetHz *= 1.2
  } else if (style === 'Ultra-Plinian') {
    result.levels.rumble *= 1.15
    result.blast *= 1.15
    result.tail *= 1.2
  }
  return result
}

export function acousticDistance(distance: number) {
  return 1 / Math.sqrt(1 + (Math.max(0, distance) / 4500) ** 2)
}

export function catastrophicEruption(kind: VolcanoKind, style: EruptionStyle) {
  return (kind === 'strato' || kind === 'caldera') &&
    (style === 'Plinian' || style === 'Ultra-Plinian' || style === 'Vulcanian')
}

/** Simulation-driven layer envelopes. Silent effects stay silent, even on snowy sites. */
export function volcanoMix(state: VolcanoSoundState) {
  const profile = eruptionVoice(state.kind, state.style)
  const levels: Record<SoundLayer, number> = { rumble: 0, jet: 0, lava: 0, steam: 0, lahar: 0, grit: 0 }
  const distance = acousticDistance(state.distance)
  const surge = ventActivity(0, state.time)
  const active = state.phase === 'erupting' && state.progress >= 0
  const strength = active ? clamp(state.intensity, 0, 1) : 0
  const pulse = catastrophicEruption(state.kind, state.style) ? 0.90 + surge * 0.10
    : profile.character === 'pulses' ? 0.14 + surge * 0.86 : 0.72 + surge * 0.28
  const discharge = clamp(Math.log1p(Math.max(0, state.lavaRate)) / 2.8, 0.15, 1)
  if (state.phase === 'forming') {
    const growth = smoothstep(0, 0.3, state.progress)
    const fade = 1 - smoothstep(0.92, 1, state.progress)
    levels.rumble = (0.6 + growth * 0.5) * fade
    levels.grit = (0.06 + growth * 0.10) * fade * clamp(state.steam * 2, 0, 1)
    // Ash cloud and smoke plumes hiss and rustle while the edifice grows.
    levels.steam = (0.55 + growth * 0.35) * fade * clamp(state.steam * 2, 0, 1) +
      clamp(state.waterContact,0,1)*.9
    // Magma in the growing chamber bubbles before any surface stream exists.
    levels.lava = (0.12 + growth * 0.22) * fade
    if (state.kind==='fissure') {
      levels.jet=state.lava*discharge*pulse*.95
      levels.lava=state.lava*discharge*(.5+surge*.25)
      levels.grit+=smoothstep(.012,.055,state.progress)*(1-smoothstep(.32,.56,state.progress))*.72
    }
  } else {
    levels.rumble = strength * (state.kind === 'shield' ? 0.85 : 0.5 + state.ash * 0.5) * pulse
    levels.jet = strength * pulse * (0.55 + clamp(state.pressure / 250, 0, 1) * 0.45)
    levels.lava = clamp(state.lava, 0, 1) * discharge * (0.65 + surge * 0.35)
    levels.steam = strength * state.steam * (0.55 + surge * 0.45) +
      clamp(state.waterContact, 0, 1) * 0.9
    levels.lahar = clamp(state.lahar, 0, 1)
    levels.grit = levels.lahar * 0.65 +
      (profile.character === 'collapse' ? strength * (0.25 + surge * 0.75) : strength * state.ash * 0.12)
    if (state.phase === 'armed') levels.steam += state.steam * 0.035
  }
  // Do not invent lava/flows after reset, nor a fresh-magma sound in a steam blast.
  if (state.phase === 'idle') for (const key of Object.keys(levels) as SoundLayer[]) levels[key] = 0
  for (const key of Object.keys(levels) as SoundLayer[])
    levels[key] = clamp(levels[key] * profile.levels[key] * distance, 0, 1.1)
  const air = 1 / (1 + Math.max(0, state.distance) / 18000)
  return {
    profile, levels, surge,
    cutoff: Math.max(300, profile.lowpass * air),
    pan: clamp(state.pan, -0.9, 0.9),
    eventActivity: active ? smoothstep(0.01, 0.2, strength) * distance : 0,
  }
}
