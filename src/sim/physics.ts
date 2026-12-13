import type { EnvironmentDef, Params, VolcanoType } from './data'
import { clamp } from '../lib/noise'
import { hasSummitSnow } from './terrainMath'
import { fissureBudget } from './fissure'

export type EruptionStyle =
  | 'Hawaiian'
  | 'Strombolian'
  | 'Vulcanian'
  | 'Plinian'
  | 'Ultra-Plinian'
  | 'Peléan'
  | 'Surtseyan'
  | 'Phreatic'

export interface Derived {
  style: EruptionStyle
  styleCode: string
  styleNote: string
  logViscosity: number
  viscosity: number
  explosivity: number
  massRate: number
  columnKm: number
  vei: number
  volumeKm3: number
  lavaRate: number
  flowKm: number
  hazardKm: number
  so2Kt: number
  ashMm: number
  steam: number
  plumeDark: number
  ashFactor: number
  tremor: number
  tilt: number
  hazards: string[]
  summary: string
  intensity: number
}

const STYLE_META: Record<EruptionStyle, { code: string; note: string }> = {
  Hawaiian: { code: 'HAW', note: 'Effusive fountains and long basaltic flows.' },
  Strombolian: { code: 'STR', note: 'Rhythmic gas bursts, bombs and scoria.' },
  Vulcanian: { code: 'VUL', note: 'Short violent blasts from a plugged vent.' },
  Plinian: { code: 'PLI', note: 'Sustained high column and tephra fall.' },
  'Ultra-Plinian': { code: 'UPL', note: 'Chamber-clearing paroxysm and collapse.' },
  'Peléan': { code: 'PEL', note: 'Viscous dome growth and collapse.' },
  Surtseyan: { code: 'SUR', note: 'Phreatomagmatic steam explosions.' },
  Phreatic: { code: 'PHR', note: 'Steam-driven, little fresh magma.' },
}

export function computeDerived(
  type: VolcanoType,
  params: Params,
  env: EnvironmentDef,
): Derived {
  const Tk = params.temperature + 273.15
  const logViscosity = clamp(
    -4.5 +
      5200 / Math.max(220, Tk - 580) +
      0.055 * (params.silica - 45) +
      0.09 * params.crystals,
    0.4,
    13,
  )
  const viscosity = Math.pow(10, logViscosity)

  const water = params.water / 100
  const explosivity = clamp(
    10 +
      14 * Math.max(0, params.volatiles - 0.8) +
      2.6 * Math.max(0, logViscosity - 2) +
      26 * water +
      0.12 * (params.pressure - 50) +
      0.04 * (params.silica - 50),
    0,
    100,
  )

  let lavaRate =
    params.supply * (1 - explosivity / 130) * (0.35 + (78 - params.silica) / 45)
  if (type.id === 'fissure') lavaRate *= 1.5
  if (type.id === 'submarine') lavaRate *= 0.55
  lavaRate = Math.max(0.02, lavaRate)

  const area = Math.PI * Math.pow(params.conduit / 2, 2)
  let massRate =
    area *
    (120 + params.pressure * 5.5) *
    (0.4 + params.volatiles * 0.35) *
    (1 - params.degassing / 160) *
    45
  // Effusive rifts are supply limited. A conduit-wide blast flux sustained
  // for the entire eruption would report far more rock than was supplied.
  if (type.id === 'fissure') massRate = lavaRate * 2400
  if (type.id === 'caldera') massRate *= 1.25
  massRate = Math.max(1500, massRate)

  const durationS = params.duration * 3600
  const volumeM3 = (massRate * durationS) / 2400
  const volumeKm3 = volumeM3 / 1e9
  const vei = clamp(Math.floor(Math.log10(Math.max(volumeM3, 1e4))) - 3, 0, 8)

  let style: EruptionStyle
  if (params.water > 72) style = 'Surtseyan'
  else if (params.water > 45) style = 'Surtseyan'
  else if (params.water > 30 && params.volatiles < 1.6) style = 'Phreatic'
  else if (logViscosity > 7.1 && params.volatiles < 4.6) style = 'Peléan'
  else if (explosivity > 78) style = vei >= 6 ? 'Ultra-Plinian' : 'Plinian'
  else if (logViscosity > 5 && params.volatiles > 2.4) style = 'Vulcanian'
  else if (logViscosity < 3.4 && params.volatiles < 2.6) style = 'Hawaiian'
  else style = 'Strombolian'

  let columnKm = 0.34 * Math.pow(massRate, 0.25)
  const columnStyle: EruptionStyle = style
  switch (columnStyle) {
    case 'Hawaiian':
      columnKm = clamp(1.1 + params.volatiles * 0.9 + params.pressure / 160, 0.4, 5)
      break
    case 'Strombolian':
      columnKm *= 0.4
      break
    case 'Vulcanian':
      // Vulcanian bursts are short-lived and ash-poor compared with a
      // sustained Plinian jet; keep them in the 6-13 km band.
      columnKm *= 0.5
      break
    case 'Peléan':
      // Dome collapse makes a violent but comparatively short-lived column;
      // it is not a sustained Plinian jet.
      columnKm *= 0.34
      break
    case 'Surtseyan':
      columnKm *= 0.45
      break
    case 'Phreatic':
      columnKm *= 0.3
      break
  }
  columnKm = clamp(columnKm, 0.25, 45)

  const rateLimit = clamp(
    0.9 * Math.pow(lavaRate, 0.62) * (1 - explosivity / 150),
    0.15,
    48,
  )
  const flowKm = type.id==='fissure'
    ? Math.min(rateLimit,fissureBudget(lavaRate,params.duration).length/1000) : rateLimit
  const hazardKm = Math.max(flowKm, columnKm * 0.7, vei * 1.4 + 1.2)
  const so2Kt = volumeKm3 * params.volatiles * 55 + params.water * 0.05
  const ashMm = (volumeKm3 * 9000) / 231

  const steam = clamp((params.water / 100) * 1.15, 0, 1)
  const ashFactor = clamp(
    (explosivity / 100) * (1 - water * 0.45) + type.profile.ash * 0.35,
    0,
    1,
  )
  const plumeDark = clamp(ashFactor * 1.25 - steam * 0.9, 0.08, 1)

  const tremor = clamp(18 + params.pressure * 2.1 + explosivity * 4.6 + (style === 'Hawaiian' ? 30 : 120), 20, 990)
  const tilt = clamp(params.pressure * 0.7 + params.chamberVolume * 1.6, 2, 220)

  const hazards: string[] = []
  if (params.water > 40) hazards.push('Phreatomagmatic blasts')
  if (ashFactor > 0.4) hazards.push('Tephra fall')
  if (columnKm > 10) hazards.push('Pyroclastic density currents')
  if (logViscosity > 6.4) hazards.push('Dome collapse')
  if (lavaRate > 7) hazards.push('Lava flows')
  if (hasSummitSnow(env, type, params))
    hazards.push('Snow melt / lahars')
  if (vei >= 5) hazards.push('Climate-affecting SO₂')
  if (!hazards.length) hazards.push('Local ash and gas')

  const summary =
    style === 'Ultra-Plinian'
      ? `Chamber-clearing column to ${columnKm.toFixed(0)} km; caldera collapse likely.`
      : style === 'Plinian'
        ? `Sustained column to ${columnKm.toFixed(0)} km with downwind tephra fall.`
        : style === 'Peléan'
          ? `Viscous dome growth; column to ${columnKm.toFixed(0)} km, collapse flows.`
          : style === 'Surtseyan'
            ? `Steam-driven blasts to ${columnKm.toFixed(1)} km. New tuff is building.`
            : style === 'Vulcanian'
              ? `Short violent blasts; ash to ${columnKm.toFixed(0)} km.`
              : style === 'Hawaiian'
                ? type.id==='fissure' ? 'Basalt fountains feed channels. Terrain can shorten the estimated runout.'
                  : `Fountains and ${flowKm.toFixed(1)} km flows. Little ash.`
                : `Bursts of scoria; ash to ${columnKm.toFixed(1)} km.`

  return {
    style,
    styleCode: STYLE_META[style].code,
    styleNote: STYLE_META[style].note,
    logViscosity,
    viscosity,
    explosivity,
    massRate,
    columnKm,
    vei,
    volumeKm3,
    lavaRate,
    flowKm,
    hazardKm,
    so2Kt,
    ashMm,
    steam,
    plumeDark,
    ashFactor,
    tremor,
    tilt,
    hazards,
    summary,
    intensity: clamp(explosivity / 100, 0.05, 1),
  }
}

export function formatMassRate(v: number) {
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}k`
  return v.toFixed(0)
}
