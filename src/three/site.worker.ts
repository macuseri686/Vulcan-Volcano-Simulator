import { ENV_BY_ID, TYPE_BY_ID, type Params, type VolcanoKind } from '../sim/data'
import { currentDemDetail, registerDem } from '../sim/dem'
import { registerLandCover } from '../sim/landcover'
import { registerCraterSurvey } from '../sim/craterSurvey'
import { Terrain } from './terrain'
import { Landscape } from './landscape'
import { Forest } from './forest'
import { Water } from './water'

export type SiteRequest = {
  id: string
  kind: VolcanoKind
  params: Params
  dem: Parameters<typeof registerDem>[1] | null
  cover?: Parameters<typeof registerLandCover>[1]
  crater: Parameters<typeof registerCraterSurvey>[0]
  finished?: boolean
}

function survey({id, kind, params, dem, cover, crater, finished}: SiteRequest) {
  if (dem) registerDem(id, dem)
  if (cover) registerLandCover(id, cover)
  registerCraterSurvey(crater)
  const env=ENV_BY_ID[id], type=TYPE_BY_ID[kind]
  const terrain=new Terrain()
  terrain.build(env,type,params)
  if (finished) terrain.setProgress(1)
  else self.postMessage('water')
  const landscape=new Landscape(terrain)
  landscape.build(env,type,params)
  const mask=env.water ? Water.surveyMask(env,terrain) : undefined
  if (finished) return {landscape:landscape.packSite(),mask}
  self.postMessage('forest')
  const stands=Forest.survey(terrain,env,params)
  return {terrain:terrain.packSite(), landscape:landscape.packSite(), mask, stands, detail:currentDemDetail()}
}

export type SiteResult = Extract<ReturnType<typeof survey>,{terrain:unknown}>
export type FinishedLandscape = Pick<SiteResult,'landscape'|'mask'>

self.onmessage = ({data}: MessageEvent<SiteRequest>) => {
  const site=survey(data)
  // Transfer ownership of large meshes and keyframes, without copying them.
  const buffers=new Set<ArrayBuffer>()
  function collect(value:unknown) {
    if (ArrayBuffer.isView(value)) buffers.add(value.buffer as ArrayBuffer)
    else if (value && typeof value==='object') {
      for (const child of Object.values(value)) collect(child)
    }
  }
  collect(site)
  self.postMessage(site,{transfer:[...buffers]})
}
