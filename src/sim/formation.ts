import type { VolcanoKind } from './data'
import { clamp, smoothstep } from '../lib/noise'
import { fissures } from './fissure'

export type FormationProcess = 'lava' | 'tephra' | 'extrusion' | 'pillow' | 'steam-blast' | 'collapse' | 'fracture' | 'resurgence'
export interface FormationEvent {
  process: FormationProcess
  start: number
  end: number
  angle: number
  vent: number
}
export interface FormationStage { start: number; label: string; explanation: string }
const event = (process: FormationProcess, start: number, end: number, angle = 0, vent = 0): FormationEvent =>
  ({ process, start, end, angle, vent })

/** Geological time-lapse, not a claim that a mountain forms in seconds.
 * Transport/ejection and the resulting deposit use this same clock. */
export const FORMATION_EVENTS: Record<VolcanoKind, FormationEvent[]> = {
  strato: [
    event('tephra', .12, .25, .6), event('lava', .23, .37, 2.1),
    event('tephra', .36, .49, 3.2), event('lava', .47, .62, 4.4),
    event('tephra', .61, .76, 5.3), event('lava', .73, .94, .9),
  ],
  shield: Array.from({ length: 6 }, (_, i) => event('lava', .1 + i * .13, .32 + i * .13, i * 2.4)),
  cinder: Array.from({ length: 9 }, (_, i) => event('tephra', .13 + i * .09, .21 + i * .09, i * 2.4)),
  caldera: [
    event('fracture', .09, .40),
    event('tephra', .43, .82), event('collapse', .59, .86), event('resurgence', .90, .99),
  ],
  dome: Array.from({ length: 4 }, (_, i) => event('extrusion', .12 + i * .19, .36 + i * .19, i * 2.4)),
  submarine: Array.from({ length: 6 }, (_, i) => event('pillow', .1 + i * .13, .32 + i * .13, i * 2.4)),
  fissure: [
    event('fracture', .015, .3),
    ...fissures.map(s=>event('lava',s.start,s.end,0,s.focus)),
  ],
  maar: Array.from({ length: 6 }, (_, i) => event('steam-blast', .16 + i * .12, .27 + i * .12, i * 2.4)),
}

export const FORMATION_STAGES: Record<VolcanoKind, FormationStage[]> = {
  strato: [
    { start: 0, label: 'Magma feeding a central vent', explanation: 'Magma rises through a conduit. A mature stratovolcano records many eruptions, not a single inflation.' },
    { start: .12, label: 'Alternating ash and lava layers', explanation: 'Explosive episodes deposit tephra; intervening lava flows cool on the flanks. Repetition builds a composite cone.' },
    { start: .76, label: 'Lava cooling · summit vent retained', explanation: 'Successive deposits steepen the cone. The final surveyed crater represents its mature, eroded form.' },
  ],
  shield: [
    { start: 0, label: 'Basalt rising from depth', explanation: 'Low-viscosity basalt reaches a vent or rift zone.' },
    { start: .1, label: 'Fluid lava spreading in successive lobes', explanation: 'Many thin, far-travelling flows overlap and cool, building broad, gentle slopes.' },
    { start: .88, label: 'Cooling flows · summit drainage', explanation: 'Lava withdrawal can leave a summit pit; repeated flows, not explosive ash, build the shield.' },
  ],
  cinder: [
    { start: 0, label: 'Gas-rich magma opening a vent', explanation: 'Expanding gas fragments basaltic magma near the surface.' },
    { start: .13, label: 'Scoria fallout building the cone', explanation: 'Strombolian bursts throw bombs and scoria. They fall around the vent and avalanche down loose slopes.' },
    { start: .85, label: 'Loose scoria settling around the crater', explanation: 'Ballistic fallout builds a steep, small cone while the central vent remains open.' },
  ],
  caldera: [
    { start: 0, label: 'Building the pre-collapse complex', explanation: 'An existing volcanic complex overlies a large magma reservoir.' },
    { start: .43, label: 'Explosive withdrawal of chamber magma', explanation: 'A large eruption removes magma and sends ash and pyroclastic density currents outward.' },
    { start: .59, label: 'Ring-fault subsidence · pyroclastic currents', explanation: 'Withdrawal removes support: the broad floor subsides while ash-rich currents spread outward. The roof is not blasted upward as a ring of lava fountains.' },
    { start: .90, label: 'Later resurgent uplift · geological time-lapse', explanation: 'This later interval is time-compressed: renewed pressure may lift the floor. Domes and lakes can develop later, not instantly during the explosive collapse.' },
  ],
  dome: [
    { start: 0, label: 'Viscous magma approaching the vent', explanation: 'Silica-rich magma is too viscous to spread into long, thin flows.' },
    { start: .12, label: 'Plug and lobes extruding', explanation: 'Slow extrusion piles thick lava over the vent; the skin cools while the interior keeps pushing.' },
    { start: .55, label: 'Spine growth · rockfalls building talus', explanation: 'Brittle outer blocks break away and tumble down, building an apron around the growing dome.' },
  ],
  submarine: [
    { start: 0, label: 'Magma reaching the seafloor', explanation: 'Submarine volcanism begins at a seafloor vent; water pressure and depth control fragmentation.' },
    { start: .1, label: 'Pillow lobes budding and quenching', explanation: 'Water chills a basalt skin. Fresh lava breaks through it to form successive rounded pillows and rubble.' },
    { start: .70, label: 'New island · lava spilling over the rim', explanation: 'As the rim rises clear of the waves, basalt spills down the exposed flanks and quenches at the shore.' },
  ],
  fissure: [
    { start: 0, label: 'Extension opening a dike-fed fissure', explanation: 'A magma-filled dike propagates through fractures; vents open along a line rather than one summit.' },
    { start: .14, label: 'Lava curtains advancing along the crack', explanation: 'Successive fissure segments feed fountains and lava sheets; spatter accumulates beside the vents.' },
    { start: .46, label: 'Fountains concentrating at main vents', explanation: 'Short-lived cracks fall quiet as discharge concentrates at persistent vents, building asymmetric spatter cones.' },
    { start: .75, label: 'Overlapping sheets cooling into a lava field', explanation: 'Basalt floods the adjacent ground while small ramparts mark the fissure.' },
  ],
  maar: [
    { start: 0, label: 'Magma meeting shallow groundwater', explanation: 'A maar forms where rising magma encounters groundwater, not by collapse of a large magma chamber.' },
    { start: .16, label: 'Steam blasts excavating country rock', explanation: 'Repeated phreatomagmatic explosions fragment and eject old ground as well as juvenile magma.' },
    { start: .65, label: 'Base surges and fallout building a tuff ring', explanation: 'Low outward-moving surges and falling debris build a low rim around the excavated crater.' },
  ],
}

const columbiaStages=[
  {start:0,label:'Miocene · Eastern fissures open',explanation:'A regional reconstruction at about 16 million years ago. Long northwest-trending dikes feed surface vents in the Washington–Oregon–Idaho border region.'},
  {start:.055,label:'Imnaha · Early basalt sheets',explanation:'Early floods fill low ground around the eastern vents. Each animated pulse represents multiple eruptions separated by quiet intervals.'},
  {start:.234,label:'Grande Ronde · Basin flooding',explanation:'The main phase: overlapping sheets fed by the Chief Joseph dike swarm build a broad basalt plateau.'},
  {start:.44,label:'Across the ancestral Cascades',explanation:'Large flows escape westward through a broad lowland in the Miocene volcanic arc, before the modern gorge formed.'},
  {start:.56,label:'SW Washington · Pacific coast',explanation:'Lava spreads through the Portland Basin and lower Columbia lowlands. Some flows cross the Coast Range to the Pacific.'},
  {start:.727,label:'Wanapum · Renewed flooding',explanation:'Younger flows cover parts of the earlier plateau and follow westward lowlands again. Individual flow boundaries are approximate.'},
  {start:.935,label:'Cooling · Layered basalt',explanation:'The dark deposits show a generalized cumulative footprint based on USGS mapping. This time-lapse compresses many separate floods.'},
].map(stage=>({...stage,start:stage.start*2/3})).concat([
  {start:2/3,label:'Sediment blankets the basalt',explanation:'Rivers deposit sand and gravel. Fine windblown silt accumulates as loess across much of the plateau, burying older flows.'},
  {start:.72,label:'Uplift · Columbia cuts its gorge',explanation:'As the Cascades rise, the Columbia cuts down through rock over millions of years. Erosion reveals stacked basalt flows.'},
  {start:.77,label:'Ice Age · Glaciers advance',explanation:'Mountain glaciers expand. Lobes of the Cordilleran ice sheet push south into the Puget Lowland and the Okanogan Valley.'},
  {start:.791,label:'Puget lobe · Carving the Sound',explanation:'Ice advances between the Olympics and Cascades. Repeated glaciations and meltwater beneath the ice deepen troughs in the soft sediment of the Puget Lowland.'},
  {start:.815,label:'Ice dam · Lake Missoula fills',explanation:'A tongue of the Cordilleran ice sheet blocks the Clark Fork River in northern Idaho. River water and glacial meltwater back up into western Montana.'},
  {start:.837,label:'Ice dam fails · Missoula floods',explanation:'Water escapes through the ice dam and races west past Spokane. The dam reforms, the lake refills and the cycle repeats.'},
  {start:.863,label:'Scablands · Floods scour basalt',explanation:'Floods split across eastern Washington, stripping soil and carving coulees. Water backs up at Wallula Gap before draining through the Columbia Gorge to the Pacific.'},
  {start:.915,label:'Ice retreats · Glacial lakes',explanation:'The Juan de Fuca lobe retreats first. As the Puget lobe pulls north, lakes Russell and Bretz successively occupy the newly exposed basins.'},
  {start:.963,label:'Puget Sound · Pacific returns',explanation:'Admiralty Inlet opens and seawater enters the glacial troughs through the Strait of Juan de Fuca. To the east, the receding floods leave basalt channels and cliffs exposed.'},
])
export function formationStage(kind: VolcanoKind, progress: number, site?:string) {
  const stages = site==='columbia' ? columbiaStages : FORMATION_STAGES[kind]
  return [...stages].reverse().find(stage => progress >= stage.start) ?? stages[0]
}

export function eventProgress(event: FormationEvent, progress: number) {
  return clamp((progress - event.start) / (event.end - event.start), 0, 1)
}

const DEPOSITS = Object.fromEntries(Object.entries(FORMATION_EVENTS).map(([kind, events]) =>
  [kind, events.filter(e => !['collapse', 'fracture', 'resurgence'].includes(e.process))],
)) as Record<VolcanoKind, FormationEvent[]>

export function depositionFraction(kind: VolcanoKind, progress: number, delay = 0, azimuth?: number) {
  const deposits = DEPOSITS[kind]
  let sum = 0, total = 0
  for (const e of deposits) {
    const directional = azimuth !== undefined && (e.process === 'lava' || e.process === 'extrusion' || e.process === 'pillow')
    const weight = directional ? .12 + .88 * Math.pow(.5 + .5 * Math.cos(azimuth - e.angle), 3) : 1
    sum += weight * smoothstep(e.start + delay, e.end + delay, progress)
    total += weight
  }
  return sum / total
}

export function formationKeyframes(kind: VolcanoKind) {
  const times = [0, .06, .12, .3, .5, .7, .9, .96, 1]
  if (kind === 'caldera') times.push(.55) // ring mouths begin opening
  for (const e of FORMATION_EVENTS[kind]) times.push(e.start, (e.start + e.end) / 2, e.end)
  return [...new Set(times.map(t => Math.min(1, Math.round(t * 10000) / 10000)))].sort((a, b) => a - b)
}

export function formationReservoir(kind: VolcanoKind, progress: number) {
  // A caldera's chamber pre-exists the sequence: it starts full, is emptied by
  // the collapse-forming eruption, then partially refills during resurgence.
  if (kind === 'caldera') {
    return clamp(1 - .85 * smoothstep(.43, .62, progress) + .37 * smoothstep(.86, .98, progress), 0, 1)
  }
  const fill = clamp(progress / .12, 0, 1)
  return clamp(fill - .12 * depositionFraction(kind, progress), 0, 1)
}

export function formationActivity(kind: VolcanoKind, progress: number, time = progress) {
  const activity = { tephra: 0, steam: 0, lava: 0, collapse: 0 }
  for (const event of FORMATION_EVENTS[kind]) {
    if (progress < event.start || progress >= event.end) continue
    const pulse = Math.sin(eventProgress(event, time) * Math.PI)
    if (event.process === 'tephra') activity.tephra = Math.max(activity.tephra, pulse)
    else if (event.process === 'steam-blast') activity.steam = Math.max(activity.steam, pulse)
    else if (event.process === 'collapse') activity.collapse = pulse
    else if (event.process === 'lava' || event.process === 'pillow') activity.lava = Math.max(activity.lava, pulse)
  }
  return activity
}
