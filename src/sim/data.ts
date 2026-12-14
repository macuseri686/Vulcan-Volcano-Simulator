/**
 * VULCAN — specimen and site catalogue.
 *
 * All physical defaults are ordered-of-magnitude realistic so that the
 * reduced-order model in physics.ts produces recognisable behaviour:
 * basalt → Hawaiian fountains, rhyolite → Plinian columns, external water →
 * Surtseyan steam blasts.
 */

export type ParamKey =
  | 'silica'
  | 'temperature'
  | 'volatiles'
  | 'crystals'
  | 'pressure'
  | 'chamberVolume'
  | 'conduit'
  | 'degassing'
  | 'water'
  | 'supply'
  | 'duration'
  | 'wind'
  | 'humidity'
  | 'snowLine'

export type ParamGroup = 'magma' | 'plumbing' | 'surface'

export interface ParamDef {
  key: ParamKey
  label: string
  short: string
  unit: string
  min: number
  max: number
  step: number
  group: ParamGroup
  decimals: number
  hint: string
}

export type Params = Record<ParamKey, number>

export const PARAM_GROUPS: { id: ParamGroup; label: string; note: string }[] = [
  { id: 'magma', label: 'Magma', note: 'Chamber chemistry & charge' },
  { id: 'plumbing', label: 'Plumbing', note: 'Conduit, gas & supply' },
  { id: 'surface', label: 'Surface', note: 'Atmosphere & setting' },
]

export const PARAM_DEFS: ParamDef[] = [
  {
    key: 'silica',
    label: 'Silica Content',
    short: 'SiO₂',
    unit: '%',
    min: 45,
    max: 78,
    step: 1,
    group: 'magma',
    decimals: 0,
    hint: 'More silica → longer polymer chains → stiffer magma → more explosive eruptions.',
  },
  {
    key: 'temperature',
    label: 'Magma Temperature',
    short: 'T',
    unit: '°C',
    min: 700,
    max: 1250,
    step: 5,
    group: 'magma',
    decimals: 0,
    hint: 'Hotter magma is runnier. Cooling locks crystals and stalls the conduit.',
  },
  {
    key: 'volatiles',
    label: 'Volatile Content',
    short: 'H₂O',
    unit: 'wt%',
    min: 0.1,
    max: 6,
    step: 0.1,
    group: 'magma',
    decimals: 1,
    hint: 'Dissolved water and CO₂ exsolve as pressure drops — the engine of an explosive eruption.',
  },
  {
    key: 'crystals',
    label: 'Crystal Fraction',
    short: 'φ',
    unit: '%',
    min: 0,
    max: 35,
    step: 1,
    group: 'magma',
    decimals: 0,
    hint: 'Crystals thicken magma dramatically, even at high temperature.',
  },
  {
    key: 'pressure',
    label: 'Chamber Pressure',
    short: 'P',
    unit: 'MPa',
    min: 20,
    max: 260,
    step: 1,
    group: 'magma',
    decimals: 0,
    hint: 'Overpressure drives ascent rate and the violence of the opening blast.',
  },
  {
    key: 'chamberVolume',
    label: 'Chamber Volume',
    short: 'V',
    unit: 'km³',
    min: 0.2,
    max: 80,
    step: 0.2,
    group: 'magma',
    decimals: 1,
    hint: 'How much magma is available. Large chambers sustain long, high-VEI eruptions.',
  },
  {
    key: 'conduit',
    label: 'Conduit Width',
    short: 'd',
    unit: 'm',
    min: 5,
    max: 60,
    step: 1,
    group: 'plumbing',
    decimals: 0,
    hint: 'A wider conduit carries a higher mass flux — taller columns, bigger VEI.',
  },
  {
    key: 'degassing',
    label: 'Degassing Efficiency',
    short: 'δ',
    unit: '%',
    min: 0,
    max: 100,
    step: 1,
    group: 'plumbing',
    decimals: 0,
    hint: 'Efficient open-system degassing bleeds gas quietly — effusive, not explosive.',
  },
  {
    key: 'water',
    label: 'External Water',
    short: 'H₂Oₓ',
    unit: '%',
    min: 0,
    max: 100,
    step: 1,
    group: 'plumbing',
    decimals: 0,
    hint: 'Groundwater, sea or ice flashing to steam. Above ~45% the eruption turns phreatomagmatic.',
  },
  {
    key: 'supply',
    label: 'Magma Supply',
    short: 'Q',
    unit: 'm³/s',
    min: 0.1,
    max: 100,
    step: 0.1,
    group: 'plumbing',
    decimals: 1,
    hint: 'Steady-state recharge. Controls lava effusion rate and flow runout.',
  },
  {
    key: 'duration',
    label: 'Eruption Duration',
    short: 't',
    unit: 'h',
    min: 0.1,
    max: 24,
    step: 0.1,
    group: 'surface',
    decimals: 1,
    hint: 'Longer eruptions erupt more volume and push the VEI higher.',
  },
  {
    key: 'wind',
    label: 'Wind Speed',
    short: 'u',
    unit: 'km/h',
    min: 0,
    max: 120,
    step: 1,
    group: 'surface',
    decimals: 0,
    hint: 'Shears the plume downwind and drives ash fall across the landscape.',
  },
  {
    key: 'humidity',
    label: 'Humidity',
    short: 'RH',
    unit: '%',
    min: 0,
    max: 100,
    step: 1,
    group: 'surface',
    decimals: 0,
    hint: 'Damp air makes a denser, whiter plume and favours lightning.',
  },
  {
    key: 'snowLine',
    label: 'Snow Line',
    short: 'z❄',
    unit: 'm',
    min: 0,
    max: 5200,
    step: 50,
    group: 'surface',
    decimals: 0,
    hint: 'Altitude where permanent snow begins. Eruptions melt it — and can trigger lahars.',
  },
]

export const PARAM_BY_KEY: Record<ParamKey, ParamDef> = Object.fromEntries(
  PARAM_DEFS.map((p) => [p.key, p]),
) as Record<ParamKey, ParamDef>

const BASE: Params = {
  silica: 55,
  temperature: 1050,
  volatiles: 2.5,
  crystals: 10,
  pressure: 100,
  chamberVolume: 10,
  conduit: 20,
  degassing: 35,
  water: 10,
  supply: 15,
  duration: 3,
  wind: 25,
  humidity: 55,
  snowLine: 2500,
}

export const BASE_PARAMS: Params = { ...BASE }

/* ------------------------------------------------------------------ */
/* Volcano specimens                                                   */
/* ------------------------------------------------------------------ */

export type VolcanoKind =
  | 'strato'
  | 'shield'
  | 'caldera'
  | 'cinder'
  | 'fissure'
  | 'dome'
  | 'submarine'
  | 'maar'

export interface VolcanoType {
  id: VolcanoKind
  numeral: string
  name: string
  subtitle: string
  classification: string
  examples: string
  summary: string
  signature: string
  accent: string
  profile: {
    height: number
    radius: number
    crater: number
    ash: number
  }
  defaults: Partial<Params>
  camera: { distance: number; elevation: number; azimuth: number }
  /** Characteristic site, applied when the specimen is loaded. */
  site: string
}

export const VOLCANO_TYPES: VolcanoType[] = [
  {
    id: 'strato',
    numeral: 'I',
    name: 'Stratovolcano',
    subtitle: 'Composite cone',
    classification: 'Andesitic · explosive',
    examples: 'Fujisan · Vesuvius · Rainier',
    summary:
      'Alternating lava and tephra build a steep concave cone. Gas-rich andesite produces vertical columns and lethal pyroclastic flows.',
    signature: 'Plinian column · pyroclastic flows · lahars',
    accent: '#e2a45c',
    profile: { height: 3050, radius: 4600, crater: 470, ash: 0.34 },
    defaults: {
      silica: 62,
      temperature: 960,
      volatiles: 3.6,
      crystals: 14,
      pressure: 140,
      chamberVolume: 18,
      conduit: 24,
      degassing: 45,
      water: 12,
      supply: 9,
      duration: 3,
      wind: 28,
      humidity: 55,
      // The cone tops out near 3,000 m in this environment; a 2,650 m snow
      // line leaves only a thin ragged crown. Sit it lower so the upper third
      // carries a proper snowfield.
      snowLine: 2280,
    },
    // North-breach three-quarter view: see into the surveyed crater instead
    // of looking at its intact back wall.
    camera: { distance: 6900, elevation: 23, azimuth: -72 },
    site: 'mountain',
  },
  {
    id: 'shield',
    numeral: 'II',
    name: 'Shield Volcano',
    subtitle: 'Basaltic dome',
    classification: 'Basaltic · effusive',
    examples: 'Kīlauea · Mauna Loa · Skjaldbreiður',
    summary:
      'Runny basalt spreads far and thin, stacking thousands of flows into a broad, gently sloping shield with a summit lava lake.',
    signature: 'Lava fountains · long flows · lava lake',
    accent: '#dd8a4f',
    profile: { height: 1600, radius: 8600, crater: 330, ash: 0.1 },
    defaults: {
      silica: 50,
      temperature: 1150,
      volatiles: 1.2,
      crystals: 5,
      pressure: 60,
      chamberVolume: 45,
      conduit: 18,
      degassing: 20,
      water: 4,
      supply: 42,
      duration: 8,
      wind: 20,
      humidity: 62,
      snowLine: 3400,
    },
    camera: { distance: 12500, elevation: 11, azimuth: 44 },
    site: 'ocean',
  },
  {
    id: 'caldera',
    numeral: 'III',
    name: 'Caldera',
    subtitle: 'Supervolcanic collapse',
    classification: 'Rhyolitic · ultra-explosive',
    examples: 'Yellowstone · Toba · Campi Flegrei',
    summary:
      'An enormous silicic chamber empties in one paroxysm. The roof collapses, leaving a vast depression ringed by ignimbrite.',
    signature: 'Ultra-Plinian column · ignimbrite · collapse',
    accent: '#d8694f',
    profile: { height: 760, radius: 9800, crater: 2500, ash: 0.95 },
    defaults: {
      silica: 74,
      temperature: 850,
      volatiles: 5.5,
      crystals: 20,
      pressure: 220,
      chamberVolume: 75,
      conduit: 46,
      degassing: 70,
      water: 16,
      supply: 20,
      duration: 6,
      wind: 34,
      humidity: 48,
      snowLine: 2800,
    },
    camera: { distance: 9800, elevation: 19, azimuth: 32 },
    site: 'basin',
  },
  {
    id: 'cinder',
    numeral: 'IV',
    name: 'Cinder Cone',
    subtitle: 'Scoria cone',
    classification: 'Basaltic scoria · Strombolian',
    examples: 'Parícutin · Cerro Negro · Sunset Crater',
    summary:
      'A short-lived mound of welded scoria and ash. Bursts of incandescent bombs build the cone in months, then fall silent.',
    signature: 'Strombolian bursts · bomb field · short life',
    accent: '#e5c05b',
    profile: { height: 380, radius: 980, crater: 260, ash: 0.62 },
    defaults: {
      silica: 52,
      temperature: 1100,
      volatiles: 2.2,
      crystals: 8,
      pressure: 70,
      chamberVolume: 0.6,
      conduit: 10,
      degassing: 30,
      water: 6,
      supply: 6,
      duration: 0.5,
      wind: 22,
      humidity: 45,
      snowLine: 3400,
    },
    camera: { distance: 2350, elevation: 15, azimuth: 40 },
    site: 'basin',
  },
  {
    id: 'fissure',
    numeral: 'V',
    name: 'Fissure Field',
    subtitle: 'Flood basalt',
    classification: 'Basaltic · fissure swarm',
    examples: 'Laki · Krafla · Holuhraun',
    summary:
      'The crust tears open along a rift. A curtain of fire feeds unconstrained lava that floods the plain and builds spatter ramparts.',
    signature: 'Curtain of fire · flood lava · spatter ramparts',
    accent: '#c9784a',
    profile: { height: 420, radius: 4200, crater: 120, ash: 0.28 },
    defaults: {
      silica: 49,
      temperature: 1170,
      volatiles: 1.0,
      crystals: 3,
      pressure: 50,
      chamberVolume: 35,
      conduit: 16,
      degassing: 15,
      water: 2,
      supply: 65,
      duration: 12,
      wind: 32,
      humidity: 70,
      snowLine: 3200,
    },
    camera: { distance: 3000, elevation: 22, azimuth: 61 },
    site: 'rift',
  },
  {
    id: 'dome',
    numeral: 'VI',
    name: 'Lava Dome',
    subtitle: 'Peléan plug',
    classification: 'Dacitic · viscous',
    examples: 'Mont Pelée · Soufrière Hills · St. Helens 2004',
    summary:
      'Thick, degassed lava piles up over the vent as a plug. When a flank gives way the dome collapses into block-and-ash flows.',
    signature: 'Spine growth · dome collapse · block-and-ash flows',
    accent: '#d98c78',
    profile: { height: 820, radius: 1250, crater: 90, ash: 0.55 },
    defaults: {
      silica: 70,
      temperature: 870,
      volatiles: 3.2,
      crystals: 26,
      pressure: 165,
      chamberVolume: 3,
      conduit: 18,
      degassing: 62,
      water: 8,
      supply: 3,
      duration: 5,
      wind: 18,
      humidity: 72,
      snowLine: 3000,
    },
    camera: { distance: 3400, elevation: 11, azimuth: 42 },
    site: 'mountain',
  },
  {
    id: 'submarine',
    numeral: 'VII',
    name: 'Submarine Volcano',
    subtitle: 'Surtseyan seamount',
    classification: 'Basaltic · phreatomagmatic',
    examples: 'Surtsey · Hunga Tonga · Loihi',
    summary:
      'Seawater meets hot basalt and flashes to steam, blasting fragmented tuff into the air until a newborn island breaks the surface.',
    signature: 'Steam blasts · tuff cone · new island',
    accent: '#6fb7b7',
    profile: { height: 1250, radius: 6200, crater: 380, ash: 0.2 },
    defaults: {
      silica: 50,
      temperature: 1100,
      volatiles: 2.0,
      crystals: 5,
      pressure: 75,
      chamberVolume: 12,
      conduit: 20,
      degassing: 25,
      water: 88,
      supply: 16,
      duration: 2,
      wind: 26,
      humidity: 92,
      snowLine: 4000,
    },
    camera: { distance: 8600, elevation: 8, azimuth: 46 },
    site: 'ocean',
  },
  {
    id: 'maar',
    numeral: 'VIII',
    name: 'Maar & Tuff Ring',
    subtitle: 'Phreatomagmatic crater',
    classification: 'Basaltic · hydromagmatic',
    examples: 'Ukinrek · Laacher See · Diamond Head',
    summary:
      'Rising magma hits shallow groundwater. Steam explosions excavate a wide, low crater and scatter a ring of fine tuff across the plain.',
    signature: 'Steam explosions · crater lake · tuff ring',
    accent: '#b9b874',
    profile: { height: 260, radius: 1800, crater: 720, ash: 0.7 },
    defaults: {
      silica: 48,
      temperature: 1110,
      volatiles: 1.6,
      crystals: 4,
      pressure: 55,
      chamberVolume: 0.4,
      conduit: 14,
      degassing: 12,
      water: 96,
      supply: 5,
      duration: 0.4,
      wind: 20,
      humidity: 65,
      snowLine: 3200,
    },
    camera: { distance: 4300, elevation: 14, azimuth: 40 },
    site: 'basin',
  },
]

export const TYPE_BY_ID: Record<string, VolcanoType> = Object.fromEntries(
  VOLCANO_TYPES.map((t) => [t.id, t]),
)

export function typeDefaults(kind: VolcanoKind): Params {
  return { ...BASE, ...TYPE_BY_ID[kind].defaults }
}

/* ------------------------------------------------------------------ */
/* Sites                                                               */
/* ------------------------------------------------------------------ */

export interface EnvironmentDef {
  id: string
  location: string
  numeral: string
  name: string
  subtitle: string
  note: string
  platform: number
  seaLevel: number
  water: boolean
  relief: number
  snow: number
  veg: number
  sand: number
  fogColor: string
  fogDensity: number
  ground: string
  sky: { turbidity: number; rayleigh: number; mie: number; mieG: number }
  hdri: 'day' | 'crisp' | 'sunset' | 'overcast'
  exposure: number
  sunElevation: number
  sunAzimuth: number
  hour: number
  weather?: import('./lighting').WeatherKind
}

export const ENVIRONMENTS: EnvironmentDef[] = [
  {
    id: 'ocean',
    numeral: '01',
    name: 'Open Ocean',
    location: 'Pacific Ocean · simulated island arc',
    subtitle: 'Island arc · sea level',
    note: 'A seamount breaches the Pacific. Steam, surf and a brand-new coastline.',
    platform: -420,
    seaLevel: 0,
    water: true,
    relief: 220,
    snow: 0,
    veg: 0.14,
    sand: 0.55,
    fogColor: '#a9c0cd',
    fogDensity: 0.000019,
    ground: '#6f7f74',
    sky: { turbidity: 4.5, rayleigh: 1.6, mie: 0.004, mieG: 0.83 },
    hdri: 'day',
    exposure: 0.6,
    sunElevation: 37,
    sunAzimuth: 140,
    hour: 14.2,
  },
  {
    id: 'mountain',
    weather: 'storm',
    numeral: '02',
    name: 'Mountain Arc',
    location: 'Nisqually Valley, Mount Rainier, Washington, USA',
    subtitle: 'Continental arc · alpine',
    note: 'A glaciated cordillera on a subduction margin. Snowfields and thin air.',
    platform: 620,
    seaLevel: 0,
    water: false,
    relief: 2750,
    snow: 0.88,
    veg: 0.52,
    sand: 0,
    fogColor: '#b3c3d0',
    fogDensity: 0.000026,
    ground: '#5b6154',
    sky: { turbidity: 2.6, rayleigh: 1.15, mie: 0.003, mieG: 0.8 },
    hdri: 'crisp',
    exposure: 0.68,
    sunElevation: 42,
    sunAzimuth: 160,
    hour: 9.2,
  },
  {
    id: 'fault',
    numeral: '03',
    name: 'Fault Line',
    location: 'San Andreas Fault, Parkfield, California, USA',
    subtitle: 'Strike-slip · fractured crust',
    note: 'A lateral fault slices the range. Springs, scarps and offset streams.',
    platform: 760,
    seaLevel: 0,
    water: false,
    relief: 1650,
    snow: 0.12,
    veg: 0.24,
    sand: 0.1,
    fogColor: '#c8b79c',
    fogDensity: 0.000031,
    ground: '#6c5d47',
    sky: { turbidity: 6.5, rayleigh: 0.85, mie: 0.007, mieG: 0.86 },
    hdri: 'sunset',
    exposure: 0.68,
    sunElevation: 31,
    sunAzimuth: 220,
    hour: 16.6,
  },
  {
    id: 'rift',
    numeral: '04',
    name: 'Rift Zone',
    location: 'Lake Naivasha, Great Rift Valley, Kenya',
    subtitle: 'Kenya Rift · Naivasha basin',
    note: 'Surveyed East African Rift terrain: fault-bounded highlands, a low basin and volcanic fissures.',
    platform: 980,
    seaLevel: 0,
    water: false,
    relief: 780,
    snow: 0.04,
    veg: 0.55,
    sand: 0.06,
    fogColor: '#bac1c4',
    fogDensity: 0.000034,
    ground: '#5e5141',
    sky: { turbidity: 5.2, rayleigh: 1.0, mie: 0.006, mieG: 0.85 },
    hdri: 'sunset',
    exposure: 0.87,
    sunElevation: 38,
    sunAzimuth: 200,
    hour: 15.4,
  },
  {
    id: 'coast',
    numeral: '05',
    name: 'Coastal Plain',
    location: 'Kīlauea south coast, Hawaiʻi Island, USA',
    subtitle: 'Hawaiʻi Island · south coast',
    note: 'Surveyed volcanic coastline where fresh lava meets the Pacific.',
    platform: 22,
    seaLevel: 0,
    water: true,
    relief: 340,
    snow: 0,
    veg: 0.72,
    sand: 1,
    fogColor: '#bfd0cf',
    fogDensity: 0.000024,
    ground: '#6f7860',
    sky: { turbidity: 4.0, rayleigh: 1.35, mie: 0.004, mieG: 0.82 },
    hdri: 'day',
    exposure: 0.63,
    sunElevation: 34,
    sunAzimuth: 118,
    hour: 10.2,
  },
  {
    id: 'glacier',
    weather: 'snow',
    numeral: '06',
    name: 'Glacial Highlands',
    location: 'Denali, Alaska Range, Alaska, USA',
    subtitle: 'Ice cap · jökulhlaup',
    note: 'An ice-capped massif. Subglacial eruptions melt tunnels and unleash floods.',
    platform: 1280,
    seaLevel: 0,
    water: false,
    relief: 2150,
    snow: 1,
    veg: 0.04,
    sand: 0,
    fogColor: '#d2dde5',
    fogDensity: 0.000035,
    ground: '#8d9498',
    sky: { turbidity: 1.8, rayleigh: 0.75, mie: 0.003, mieG: 0.78 },
    hdri: 'overcast',
    exposure: 0.7,
    sunElevation: 23,
    sunAzimuth: 190,
    hour: 9.4,
  },
  {
    id: 'basin',
    numeral: '07',
    name: 'Caldera Basin',
    location: 'Long Valley Caldera, California, USA',
    subtitle: 'Ignimbrite plateau · arid',
    note: 'A sun-bleached plateau welded by ancient ash flows. Distant ring fractures.',
    platform: 1480,
    seaLevel: 0,
    water: false,
    relief: 620,
    snow: 0.05,
    veg: 0.06,
    sand: 0.35,
    fogColor: '#d0b99c',
    fogDensity: 0.000026,
    ground: '#7a684f',
    sky: { turbidity: 7.5, rayleigh: 0.9, mie: 0.008, mieG: 0.87 },
    hdri: 'sunset',
    exposure: 0.78,
    sunElevation: 33,
    sunAzimuth: 235,
    hour: 14.7,
  },
  {
    id: 'columbia',
    numeral: '08',
    name: 'Columbia River',
    location: 'Washington & Oregon, USA · Miocene reconstruction',
    subtitle: 'Columbia River flood basalts · ~16 Ma',
    note: 'Eastern fissures flood the basin and southwest Washington. Watch the Columbia cut its gorge, Ice Age floods uncover basalt and retreating glaciers reveal Puget Sound. Modern borders; relief exaggerated.',
    platform: 120, seaLevel: 0, water: true, relief: 700,
    snow: 0, veg: 0, sand: 0,
    fogColor: '#b6c9ce', fogDensity: .000009, ground: '#675640',
    sky: { turbidity: 2.4, rayleigh: .9, mie: .003, mieG: .79 },
    hdri: 'crisp', exposure: .86, sunElevation: 41, sunAzimuth: 220, hour: 15,
  },
]

export const ENV_BY_ID: Record<string, EnvironmentDef> = Object.fromEntries(
  ENVIRONMENTS.map((e) => [e.id, e]),
)

export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
