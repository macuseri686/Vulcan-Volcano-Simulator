import { reactive } from 'vue'
import {
  ENV_BY_ID,
  TYPE_BY_ID,
  typeDefaults,
  type EnvironmentDef,
  type Params,
  type ParamKey,
  type ParamGroup,
  type VolcanoKind,
} from './data'
import { computeDerived, type Derived } from './physics'
import { solarLighting, type WeatherKind } from './lighting'

export type Phase = 'idle' | 'forming' | 'armed' | 'erupting' | 'aftermath'
export type Quality = 'cinematic' | 'high' | 'balanced'

export interface LogEntry {
  id: number
  time: string
  text: string
  tone: 'normal' | 'warn' | 'hot' | 'ok'
}

export interface Telemetry {
  pressure: number
  temperature: number
  plume: number
  tremor: number
  tilt: number
  progress: number
  fps: number
}

export interface FieldReport {
  runoutKm?: number
  date: string
  typeName: string
  envName: string
  derived: Derived
  params: Params
}

export interface SceneBridge {
  start(): void
  setScene(kind: VolcanoKind, env: EnvironmentDef, params: Params): void
  setVolcano(kind: VolcanoKind, params: Params): void
  setEnvironment(env: EnvironmentDef): void
  updateParams(params: Params): void
  setHour(hour: number): void
  setAtmosphere(weather: WeatherKind, density: number, color: string): void
  setQuality(q: Quality): void
  setAdaptiveResolution(enabled: boolean): void
  setAutoOrbit(on: boolean): void
  setShowChamber(on: boolean): void
  setDive(on: boolean): void
  setRoam(on: boolean): void
  form(): void
  erupt(): void
  reset(): void
}

let bridge: SceneBridge | null = null
let logId = 0

export function attachScene(b: SceneBridge | null) {
  bridge = b
}

function clock() {
  return new Date().toLocaleTimeString('en-GB', { hour12: false })
}

const initialType = TYPE_BY_ID.strato
const initialParams = typeDefaults('strato')
const initialEnv = ENV_BY_ID.mountain

export const state = reactive({
  booted: false,
  survey: '' as '' | 'terrain' | 'water' | 'forest',
  surveyFailed: false,
  typeId: 'strato' as VolcanoKind,
  envId: 'mountain',
  params: initialParams as Params,
  derived: computeDerived(initialType, initialParams, initialEnv) as Derived,
  phase: 'idle' as Phase,
  hour: initialEnv.hour,
  weather: (initialEnv.weather ?? 'clear') as WeatherKind,
  fogDensity: 1,
  fogColor: '#b3c3d0',
  autoOrbit: true,
  showChamber: true,
  dive: true,
  roam: false,
  sound: true,
  quality: 'cinematic' as Quality,
  adaptiveResolution: true,
  resolutionScale: 1,
  activeGroup: 'magma' as ParamGroup,
  log: [] as LogEntry[],
  report: null as FieldReport | null,
  telemetry: { pressure: 0, temperature: 20, plume: 0, tremor: 0, tilt: 0, progress: 0, fps: 60 } as Telemetry,
  helpOpen: false,
})

export function typeNow() {
  return TYPE_BY_ID[state.typeId]
}

export function envNow() {
  return ENV_BY_ID[state.envId]
}

export function pushLog(text: string, tone: LogEntry['tone'] = 'normal') {
  state.log.unshift({ id: ++logId, time: clock(), text, tone })
  if (state.log.length > 60) state.log.pop()
}

function recompute() {
  state.derived = computeDerived(typeNow(), state.params, envNow())
}

function siteSnapshot() {
  const {typeId,envId,phase,hour,weather,fogColor,fogDensity,params}=state
  return {typeId,envId,phase,hour,weather,fogColor,fogDensity,params:{...params}}
}

let previousSite: ReturnType<typeof siteSnapshot> | undefined
function rememberSite() {
  if (!state.survey && state.booted && bridge) previousSite=siteSnapshot()
  state.surveyFailed=false
}

function siteAtmosphere(env: EnvironmentDef) {
  state.weather = env.weather ?? 'clear'
  state.fogDensity = 1
  state.fogColor = env.fogColor
  bridge?.setAtmosphere(state.weather, state.fogDensity, state.fogColor)
}

export const actions = {
  boot() {
    state.booted = true
    bridge?.start()
    pushLog('Station powered. Optical bench calibrated.', 'ok')
    pushLog('Select a specimen, set the conditions, then press FORM.', 'normal')
  },

  selectType(kind: VolcanoKind) {
    if (kind === state.typeId && state.phase !== 'idle') return
    rememberSite()
    state.typeId = kind
    state.params = typeDefaults(kind)
    state.phase = 'idle'
    state.report = null
    const t = typeNow()
    // Each specimen is normally surveyed on its characteristic ground — a
    // shield on the ocean, a fissure swarm in a rift, a maar on a plateau.
    // The site dial can still be moved afterwards.
    const keepSite = (state.envId==='fault' && kind!=='submarine') ||
      (['ocean','columbia'].includes(state.envId) && kind==='fissure')
    const site = ENV_BY_ID[keepSite ? state.envId : t.site]
    const moved = !!site && state.envId !== site.id
    if (moved) {
      state.envId = site.id
      state.hour = site.hour
    }
    recompute()
    bridge?.setScene(kind, ENV_BY_ID[state.envId], state.params)
    if (moved) bridge?.setHour(site.hour)
    if (moved) siteAtmosphere(site)
    else bridge?.setAtmosphere(state.weather, state.fogDensity, state.fogColor)
    pushLog(`Specimen ${t.numeral} loaded — ${t.name}.`, 'ok')
    if (moved) pushLog(`Site survey matched to specimen — ${site.name}.`, 'ok')
    pushLog(t.summary, 'normal')
  },

  selectEnv(id: string) {
    const env = ENV_BY_ID[id]
    if (!env) return
    if (state.survey && id===state.envId) return
    rememberSite()
    if(id==='columbia' && state.typeId!=='fissure'){
      state.typeId='fissure'
      state.params=typeDefaults('fissure')
    }
    state.envId = id
    state.hour = env.hour
    state.phase = 'idle'
    state.report = null
    recompute()
    bridge?.setScene(state.typeId, env, state.params)
    bridge?.setHour(env.hour)
    siteAtmosphere(env)
    pushLog(`Site survey changed to ${env.name}.`, 'ok')
    pushLog(env.note, 'normal')
  },

  surveyError() {
    if (previousSite) Object.assign(state,previousSite)
    previousSite=undefined
    state.survey=''
    state.surveyFailed=true
    recompute()
    pushLog('Site could not be prepared. Previous view restored.', 'warn')
  },

  setParam(key: ParamKey, value: number) {
    state.params[key] = value
    recompute()
    bridge?.updateParams(state.params)
  },

  form() {
    if (state.survey) return
    state.surveyFailed=false
    if (state.phase === 'forming' || state.phase === 'erupting') return
    state.phase = 'forming'
    state.report = null
    state.telemetry.progress = 0
    bridge?.form()
    const t = typeNow()
    pushLog(`FORM initiated — accreting ${t.name.toLowerCase()}.`, 'warn')
  },

  erupt() {
    if (state.phase !== 'armed' && state.phase !== 'aftermath') return
    state.phase = 'erupting'
    state.telemetry.progress = 0
    bridge?.erupt()
    if(state.envId==='columbia')return pushLog('ERUPT — renewed basalt flooding along the western lowlands.', 'hot')
    const d = state.derived
    pushLog(`ERUPT — ${d.style} phase. Plume ${d.columnKm.toFixed(1)} km.`, 'hot')
  },

  reset() {
    if (state.survey) return
    state.phase = 'idle'
    state.report = null
    state.telemetry = { pressure: 0, temperature: 20, plume: 0, tremor: 0, tilt: 0, progress: 0, fps: state.telemetry.fps }
    bridge?.reset()
    pushLog('Field reset. Edifice cleared, chamber sealed.', 'warn')
  },

  setHour(hour: number) {
    state.hour = solarLighting(hour).hour
    bridge?.setHour(state.hour)
  },

  setAtmosphere(weather: WeatherKind, density: number, color: string) {
    if (!['clear', 'fog', 'snow', 'storm'].includes(weather)) return
    state.weather = weather
    state.fogDensity = Number.isFinite(density) ? Math.max(0, Math.min(3, density)) : 1
    state.fogColor = /^#[0-9a-f]{6}$/i.test(color) ? color : '#b3c3d0'
    bridge?.setAtmosphere(state.weather, state.fogDensity, state.fogColor)
  },

  setAutoOrbit(on: boolean) {
    state.autoOrbit = on
    bridge?.setAutoOrbit(on)
  },

  setShowChamber(on: boolean) {
    state.showChamber = on
    bridge?.setShowChamber(on)
  },

  setDive(on: boolean) {
    state.dive = on
    bridge?.setDive(on)
  },

  setRoam(on: boolean) {
    state.roam = on
    if (on) state.autoOrbit = false
    bridge?.setRoam(on)
    if (on) bridge?.setAutoOrbit(false)
  },

  setQuality(q: Quality) {
    state.quality = q
    bridge?.setQuality(q)
  },

  setAdaptiveResolution(enabled: boolean) {
    state.adaptiveResolution = enabled
    bridge?.setAdaptiveResolution(enabled)
  },

  toggleSound() {
    state.sound = !state.sound
  },

  setPhase(phase: Phase) {
    state.phase = phase
    if (phase === 'armed') pushLog('Edifice stable. Chamber pressurising.', 'ok')
  },

  setProgress(progress: number) {
    state.telemetry.progress = progress
  },

  setTelemetry(t: Partial<Telemetry>) {
    Object.assign(state.telemetry, t)
  },

  finishEruption(runoutKm?:number) {
    state.phase = 'aftermath'
    const d = state.derived
    state.report = {
      runoutKm,
      date: new Date().toLocaleString('en-GB', { hour12: false }),
      typeName: typeNow().name,
      envName: envNow().name,
      derived: { ...d },
      params: { ...state.params },
    }
    if(state.envId==='columbia')return pushLog('Flood ended. Basalt has cooled across the lowlands.', 'ok')
    pushLog(`Eruption ended. VEI ${d.vei}, ${d.volumeKm3.toFixed(3)} km³ DRE.`, 'hot')
    pushLog('Collecting field observations…', 'normal')
  },

  closeReport() {
    state.report = null
  },

  openHelp() {
    state.helpOpen = true
  },

  closeHelp() {
    state.helpOpen = false
  },
}
