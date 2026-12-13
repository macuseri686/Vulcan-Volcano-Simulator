import { clamp, mulberry32, smoothstep } from './noise'
import { activeFissures, eruptionRiftTime, ruptureEnd } from '../sim/fissure'
import { acousticDistance, catastrophicEruption, volcanoMix, type SoundLayer, type VolcanoSoundState } from './volcanoSound'
import type { VolcanoRecordings } from './volcanoRecordings'

type NoiseColor = 'white' | 'pink' | 'brown' | 'deep'
type SourceColor = NoiseColor | 'pressure'
const LAYERS: SoundLayer[] = ['rumble', 'jet', 'lava', 'steam', 'lahar', 'grit']

/** Independent, long, seamless stereo textures. No short repeating rumble sample. */
export function eruptionNoise(context: BaseAudioContext, color: NoiseColor, seconds = 12) {
  const length = Math.floor(context.sampleRate * seconds)
  const crossfade = Math.min(Math.floor(context.sampleRate * 0.25), Math.floor(length / 4))
  const buffer = context.createBuffer(2, length, context.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const random = mulberry32(709 + channel * 7919 + ['white', 'pink', 'brown', 'deep'].indexOf(color) * 101)
    const raw = new Float32Array(length + crossfade)
    let brown = 0, p0 = 0, p1 = 0, p2 = 0, ground = 0, subsonic = 0
    const groundAlpha = 1 - Math.exp(-2 * Math.PI * 85 / context.sampleRate)
    const subAlpha = 1 - Math.exp(-2 * Math.PI * 22 / context.sampleRate)
    for (let i = 0; i < raw.length; i++) {
      const white = random() * 2 - 1
      brown = brown * 0.994 + white * 0.045
      p0 = p0 * 0.99765 + white * 0.099046
      p1 = p1 * 0.963 + white * 0.296516
      p2 = p2 * 0.57 + white * 1.052692
      ground += groundAlpha * (white - ground)
      subsonic += subAlpha * (ground - subsonic)
      // Broadband ground motion, not a droning bass oscillator. Bake fast
      // irregular flutter into the texture, independent of render frame rate.
      const t = i / context.sampleRate
      const flutter = color === 'deep'
        ? 0.65 + 0.22 * Math.sin(t * 15.7 + Math.sin(t * 2.3 + channel)) +
          0.13 * Math.sin(t * 28.1 + Math.sin(t * 4.7))
        : 1
      raw[i] = color === 'deep' ? (ground - subsonic) * flutter
        : color === 'brown' ? brown : color === 'pink' ? (p0 + p1 + p2 + white * 0.1848) * 0.12 : white
    }
    const data = buffer.getChannelData(channel)
    let mean = 0
    for (let i = 0; i < length; i++) {
      const t = crossfade ? Math.min(1, i / crossfade) : 1
      data[i] = i < crossfade ? raw[length + i] * (1 - t) + raw[i] * t : raw[i]
      mean += data[i] / length
    }
    let energy = 0
    for (let i = 0; i < length; i++) {
      data[i] -= mean
      energy += data[i] ** 2 / length
    }
    const gain = 0.20 / Math.max(0.001, Math.sqrt(energy))
    for (let i = 0; i < length; i++) data[i] = clamp(data[i] * gain, -0.9, 0.9)
  }
  return buffer
}

/** Bipolar pressure front with damped ground-coupled bass, not a pitch sweep. */
export function eruptionPressure(context: BaseAudioContext) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 1.2), context.sampleRate)
  const data = buffer.getChannelData(0)
  let peak = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / context.sampleRate
    const front = (1 - t / 0.045) * Math.exp(-t / 0.045)
    const ground = 0.35 * Math.sin(t * Math.PI * 2 * 48) * Math.exp(-t / 0.22) +
      0.14 * Math.sin(t * Math.PI * 2 * 77) * Math.exp(-t / 0.14)
    data[i] = (front * 1.2 + ground) * Math.min(1, t / 0.0015) *
      Math.max(0, Math.min(1, (1.1 - t) / 0.15))
    peak = Math.max(peak, Math.abs(data[i]))
  }
  for (let i = 0; i < data.length; i++) data[i] *= 0.92 / Math.max(peak, 0.001)
  return buffer
}

function variation(time: number, seed: number) {
  const hash = (n: number) => {
    const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453
    return x - Math.floor(x)
  }
  const i = Math.floor(time), t = time - i, f = t * t * (3 - 2 * t)
  return hash(i) * (1 - f) + hash(i + 1) * f
}

/** Coupled slow pressure surges and faster, non-periodic gas buffeting. */
export function eruptionModulation(time: number, seed: number) {
  const surge = variation(time * 0.47, seed)
  const buffeting = variation(time * 3.7, seed + 13)
  return {
    amplitude: 0.46 + surge * 0.88 + buffeting * 0.56,
    cutoff: 0.62 + surge * 0.45 + variation(time * 1.6, seed + 29) * 0.65,
  }
}

interface Bed {
  source: AudioBufferSourceNode
  highpass: BiquadFilterNode
  filter: BiquadFilterNode
  gain: GainNode
  pan: StereoPannerNode
}
interface Voice {
  source: AudioBufferSourceNode
  gain: GainNode
  nodes: AudioNode[]
}

/**
 * A bounded Web Audio soundscape: gas/ash roar, molten flow, steam, muddy
 * transport and sediment, plus independently enveloped physical transients.
 */
export class EruptionAudioEngine {
  private readonly buffers: Record<SourceColor, AudioBuffer>
  private readonly beds = new Map<SoundLayer, Bed>()
  private readonly voices = new Set<Voice>()
  private readonly air: BiquadFilterNode
  private readonly bus: GainNode
  private readonly random = mulberry32(21941)
  private lastUpdate = -Infinity
  private key = ''
  private nextPop = 0
  private nextGravel = 0
  private nextBurst = 0
  private nextSteam = 0
  private lastSurge = 0
  private blastStarted = -Infinity
  private disposed = false
  private recordings: VolcanoRecordings = {}
  private recordedBed: Bed | null = null
  /** Sustained tremor bed during formation, from volcano-rumble.ogg. */
  private recordedRumble: Bed | null = null
  /** Ongoing eruption roar bed, from volcano-roar.ogg. */
  private recordedRoar: Bed | null = null
  private rockfalls?: Bed
  private fountains?: Bed
  private nextBreak = 0
  private quakeStarted = false

  constructor(private context: BaseAudioContext, destination: AudioNode) {
    this.buffers = {
      white: eruptionNoise(context, 'white'),
      pink: eruptionNoise(context, 'pink'),
      brown: eruptionNoise(context, 'brown'),
      deep: eruptionNoise(context, 'deep'),
      pressure: eruptionPressure(context),
    }
    this.air = context.createBiquadFilter()
    this.air.type = 'lowpass'
    this.air.frequency.value = 10000
    this.bus = context.createGain()
    this.bus.gain.value = 0.85
    this.air.connect(this.bus)
    this.bus.connect(destination)
    const colors: NoiseColor[] = ['deep', 'pink', 'brown', 'white', 'brown', 'pink']
    LAYERS.forEach((layer, i) => {
      const source = context.createBufferSource()
      source.buffer = this.buffers[colors[i]]
      source.loop = true
      source.playbackRate.value = 0.91 + i * 0.037
      const highpass = context.createBiquadFilter()
      highpass.type = 'highpass'
      highpass.frequency.value = [24, 90, 55, 650, 30, 260][i]
      const filter = context.createBiquadFilter()
      filter.type = layer === 'rumble' || layer === 'lahar' ? 'lowpass' : 'bandpass'
      filter.frequency.value = [150, 430, 260, 2300, 700, 1200][i]
      filter.Q.value = [0.55, 0.65, 0.85, 0.45, 0.5, 0.65][i]
      const gain = context.createGain()
      gain.gain.value = 0
      const pan = context.createStereoPanner()
      source.connect(highpass).connect(filter).connect(gain).connect(pan).connect(this.air)
      source.start(0, i * 1.71)
      this.beds.set(layer, { source, highpass, filter, gain, pan })
    })
  }

  setRecordings(recordings: VolcanoRecordings) {
    if (this.disposed) return
    for (const bed of [this.rockfalls,this.fountains,this.recordedRoar]) {
      if (!bed) continue
      bed.source.stop()
      for (const node of Object.values(bed)) node.disconnect()
    }
    this.recordedRoar=null
    if (this.recordedBed) {
      this.recordedBed.source.stop()
      for (const node of Object.values(this.recordedBed)) node.disconnect()
      this.recordedBed = null
    }
    this.recordings = recordings
    if (this.recordedRumble) {
      this.recordedRumble.source.stop()
      for (const node of Object.values(this.recordedRumble)) node.disconnect()
      this.recordedRumble = null
    }
    const recorded = (buffer: AudioBuffer, highpassHz: number, lowpassHz: number): Bed => {
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.playbackRate.value = 1
      const highpass = this.context.createBiquadFilter()
      highpass.type = 'highpass'
      highpass.frequency.value = highpassHz
      const filter = this.context.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = lowpassHz
      filter.Q.value = 0.5
      const gain = this.context.createGain()
      gain.gain.value = 0
      const pan = this.context.createStereoPanner()
      source.connect(highpass).connect(filter).connect(gain).connect(pan).connect(this.air)
      source.start()
      return { source, highpass, filter, gain, pan }
    }
    if (recordings.rumble) this.recordedRumble = recorded(recordings.rumble, 18, 520)
    this.rockfalls=recordings.rockfalls && recorded(recordings.rockfalls,26,8000)
    this.fountains=recordings.fountains && recorded(recordings.fountains,28,9500)
    if (recordings.roar) this.recordedRoar = recorded(recordings.roar, 24, 1400)
    if (!recordings.ambience) return
    const source = this.context.createBufferSource()
    source.buffer = recordings.ambience
    source.loop = true
    source.playbackRate.value = 0.78
    const highpass = this.context.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.value = 25
    const filter = this.context.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 1300
    filter.Q.value = 0.5
    const gain = this.context.createGain()
    gain.gain.value = 0
    const pan = this.context.createStereoPanner()
    source.connect(highpass).connect(filter).connect(gain).connect(pan).connect(this.air)
    source.start()
    this.recordedBed = { source, highpass, filter, gain, pan }
  }

  update(state: VolcanoSoundState) {
    if (this.disposed) return
    const now = this.context.currentTime
    const key = `${state.kind}:${state.style}`
    if (key !== this.key) {
      this.reset()
      this.key = key
    }
    // Smooth at audio rate; don't append hundreds of automation events per frame.
    if (now - this.lastUpdate < 0.08) return
    this.lastUpdate = now
    const mix = volcanoMix(state)
    const catastrophic = catastrophicEruption(state.kind, state.style)
    const forming = state.phase === 'forming'
    const rift=state.kind==='fissure'
    const fieldAudio=rift && this.rockfalls && this.fountains
    const p=state.progress
    const activity=rift && (forming || state.phase==='erupting' && p>=0)
      ? activeFissures(forming ? p : eruptionRiftTime(p)).length : 0
    const distance=acousticDistance(state.distance)
    const failure=rift && forming ? smoothstep(.014,.029,p)*(1-smoothstep(ruptureEnd-.1,ruptureEnd,p)) : 0
    // Hand off from the initial slip to a looping tremor. Track geological
    // progress, including slow frames, until the last splay has settled.
    const tremor=rift && forming ? distance*smoothstep(.014,.048,p)*
      (1-smoothstep(ruptureEnd,ruptureEnd+.055,p))*(.86+.24*variation(state.time*.73,17)) : 0
    // First slip precedes the falling blocks. Stagger the impacts so the
    // shudder carries through the recorded talus without an explosion.
    if (!forming) this.quakeStarted=false
    if (rift && forming && !this.quakeStarted && p>=.014 && p<.12) {
      this.quakeStarted=true
      this.shot('deep',24,175,5.6,distance*1.6,mix.pan,now,.12,85,1.1)
      this.shot('brown',42,320,3.4,distance*1.25,mix.pan,now+.1,.05,120,.7)
      for (const delay of [.32,.56,1.04,1.26,1.93,2.62]) {
        const pan=mix.pan+(this.random()-.5)*.65
        const level=distance/(1+delay*.65)
        this.shot('brown',37,760,1.2,level,pan,now+delay,.015,140,.09)
        this.shot(this.recordings.fracture?'fracture':'pink',95,2800,.34,
          level*.65,pan,now+delay+.04,.003,680,.11)
      }
    }
    const jet=activity ? (.42+.56*Math.sqrt(activity/70))*clamp(state.lavaRate/85,.35,1.15) : 0
    this.rockfalls?.gain.gain.setTargetAtTime(failure*distance*2.7,now,.24)
    this.fountains?.gain.gain.setTargetAtTime(jet*distance,now,.38)
    this.fountains?.pan.pan.setTargetAtTime(mix.pan,now,.35)
    const deepRumble = catastrophic || forming || state.kind === 'shield'
    this.air.frequency.setTargetAtTime(mix.cutoff, now, 0.35)
    let rumbleLevel = 0
    LAYERS.forEach((layer, i) => {
      const bed = this.beds.get(layer)!
      // The rumble bed stays steadier: a deeper swell read as intermittent.
      const swell = (layer === 'rumble' ? 0.86 : 0.72) +
        variation(state.time * [0.35, 0.8, 1.4, 0.9, 0.45, 2.1][i], i + 1) *
        (layer === 'rumble' ? 0.24 : 0.5)
      const modulated = catastrophic && (layer === 'rumble' || layer === 'jet')
      const modulation = eruptionModulation(state.time, layer === 'rumble' ? 37 : 41)
      const weight = forming && layer === 'rumble' ? 1.1
        : forming && layer === 'steam' ? 1.0
        : catastrophic && layer === 'rumble' ? 1.85
        : state.kind === 'shield' && layer === 'rumble' ? 1.3
        : catastrophic && layer === 'jet' ? 0.85 : [0.85, 0.60, 0.50, 0.20, 0.75, 0.23][i]
      const transition = catastrophic && (layer === 'rumble' || layer === 'jet')
        ? 0.35 + Math.min(1, Math.max(0, (now - this.blastStarted - 0.8) / 5.2)) * 0.65
        : 1
      const gain = layer==='rumble' && rift && forming ? tremor :
        mix.levels[layer] * weight * swell * transition * (fieldAudio ? .08 : 1) *
        (modulated ? modulation.amplitude : 1)
      if (layer === 'jet') {
        // A broad low-mid exhaust roar, not a thin band of wind-like hiss.
        bed.filter.type = catastrophic || state.kind === 'shield' ? 'lowpass' : 'bandpass'
        bed.highpass.frequency.setTargetAtTime(catastrophic ? 55 : 90, now, 0.25)
      }
      if (layer === 'rumble') {
        // Move ground motion down in pitch, not merely up in volume. Keep
        // the 22 Hz floor so inaudible subsonics do not eat limiter headroom.
        bed.source.playbackRate.setTargetAtTime(deepRumble ? 0.62 : 0.91, now, 0.4)
        bed.highpass.frequency.setTargetAtTime(deepRumble ? 22 : 24, now, 0.25)
      }
      if (layer === 'rumble') rumbleLevel = gain
      bed.gain.gain.setTargetAtTime(gain, now, modulated ? 0.065 : layer === 'steam' ? 0.18 : 0.32)
      bed.pan.pan.setTargetAtTime(clamp(mix.pan + (i - 2.5) * mix.profile.width * 0.10, -0.95, 0.95), now, 0.4)
      const frequency = layer === 'rumble' ? forming ? 72 : mix.profile.rumbleHz * (deepRumble ? 0.78 : 2.2)
        : layer === 'jet' ? mix.profile.jetHz
          : layer === 'steam' ? mix.profile.steamHz
            : layer === 'lava' ? state.kind === 'dome' ? 150 : 330
              : layer === 'lahar' ? 750 : 1300
      const spectralMotion = catastrophic && layer === 'rumble'
        ? clamp(modulation.cutoff, 0.8, 1.15)
        : modulated ? modulation.cutoff : 0.88 + swell * 0.16
      bed.filter.frequency.setTargetAtTime(frequency * spectralMotion, now, modulated ? 0.09 : 0.3)
    })
    const sustained = state.phase === 'erupting'
      ? this.recordedRoar ?? this.recordedRumble
      : this.recordedRumble
    if (this.recordedRumble || this.recordedRoar) {
      // Only the bed matching the current phase sounds; the other rests so
      // formation tremor and eruption roar never overlap. The opening blast
      // path is untouched and still uses the pressure/impact recordings.
      // Recorded beds carry more level than the synthetic shells they replace.
      const bedLevel = Math.min(1.6, rumbleLevel * 1.7)
      for (const bed of [this.recordedRumble, this.recordedRoar]) {
        if (!bed) continue
        bed.gain.gain.setTargetAtTime(bed === sustained ? bedLevel : 0, now, 0.32)
        if (bed === sustained) bed.pan.pan.setTargetAtTime(mix.pan, now, 0.4)
      }
      // Retain a low-frequency foundation beneath the field recording.
      this.beds.get('rumble')!.gain.gain.setTargetAtTime(sustained ? tremor*.52 : rumbleLevel, now, 0.32)
    }
    if (this.recordedBed) {
      const bed = this.recordedBed
      const modulation = eruptionModulation(state.time, 53)
      const level = catastrophic ? mix.levels.rumble * 0.70 + mix.levels.jet * 0.20 : 0
      bed.gain.gain.setTargetAtTime(level * modulation.amplitude, now, 0.09)
      bed.filter.frequency.setTargetAtTime(650 * modulation.cutoff, now, 0.12)
      bed.pan.pan.setTargetAtTime(mix.pan, now, 0.3)
      bed.source.playbackRate.setTargetAtTime(0.72 + variation(state.time * 0.38, 61) * 0.15, now, 0.4)
    }
    if (fieldAudio) return
    if (mix.levels.lava > 0.025 && now >= this.nextPop) {
      const bubbly = forming || state.kind === 'shield' || state.kind === 'submarine'
      this.shot(bubbly ? 'brown' : 'pink', 60, bubbly ? 420 : 1900,
        0.10 + this.random() * 0.30, mix.levels.lava * (forming ? 2.0 : mix.profile.crackle) * (0.10 + this.random() * 0.22),
        mix.pan + (this.random() - 0.5) * mix.profile.width, now, 0.006, bubbly ? 95 : 650)
      this.nextPop = now + 0.12 + this.random() * (state.kind === 'dome' ? 1.3 : 0.55)
    }
    if (mix.levels.grit > 0.04 && now >= this.nextGravel) {
      this.shot('pink', 130, 1600, 0.04 + this.random() * 0.16,
        mix.levels.grit * (0.08 + this.random() ** 2 * 0.20),
        mix.pan + (this.random() - 0.5) * 0.5, now)
      this.nextGravel = now + 0.16 + this.random() * 0.6
    }
    if (mix.levels.steam > 0.06 && now >= this.nextSteam) {
      this.shot('white', 550, 4200, 0.3 + this.random() * 0.9,
        mix.levels.steam * 0.16, mix.pan + (this.random() - 0.5) * 0.4, now, 0.06, 1400)
      this.nextSteam = now + 1.2 + this.random() * 3
    }
    const pulsing = mix.profile.character === 'pulses' || mix.profile.character === 'wet' ||
      mix.profile.character === 'underwater' || mix.profile.character === 'collapse'
    const gasRelease = mix.surge > 0.65 && this.lastSurge <= 0.65
    if (pulsing && mix.eventActivity > 0 && now >= this.nextBurst &&
      (gasRelease || mix.profile.character !== 'pulses')) {
      const collapse = mix.profile.character === 'collapse'
      this.shot('brown', 26, collapse ? 700 : 480, collapse ? 2.8 : 0.85,
        mix.eventActivity * mix.profile.blast * 0.35, mix.pan, now, collapse ? 0.08 : 0.008, 90)
      this.shot('pink', 140, mix.profile.character === 'wet' ? 3800 : 1400, 0.55,
        mix.eventActivity * 0.18, mix.pan, now + 0.02)
      this.nextBurst = now + (collapse ? 4 : 1.8) + this.random() * 2.4
    }
    this.lastSurge = mix.surge
  }

  /** Brittle fracture, low slab impact, then a scattered trail of scree. */
  fracture(distance:number,pan:number,strength:number) {
    const now=this.context.currentTime
    const gain=acousticDistance(distance)*strength*(.7+this.random()*.6)
    if (this.recordings.fracture) {
      if (now<this.nextBreak) return
      this.nextBreak=now+.7+this.random()*2.6
      this.rockfalls?.pan.pan.setTargetAtTime(clamp(pan,-1,1),now,.2)
      this.shot('fracture',45,5300,.22,gain*.58,pan,now,.003,1800,.32)
      return
    }
    this.shot('pink',130,3400,.19,gain*.52,pan,now,.002,360)
    this.shot('brown',35,610,.95,gain*.85,pan,now+.045,.014,110)
    for (let i=0;i<4;i++) {
      const delay=.09+i*.096+this.random()*.105
      this.shot('pink',230,2700+this.random()*1300,.12+this.random()*.2,
        gain*(.22-i*.04),pan+(this.random()-.5)*.2,now+delay,.003,550)
    }
  }

  /** Triggered by the opening visual event, never by a UI button or a watcher. */
  blast(state: VolcanoSoundState, weight = 1, when = this.context.currentTime) {
    if (this.disposed) return
    if (state.kind==='fissure' && this.fountains) return
    const key = `${state.kind}:${state.style}`
    if (key !== this.key) {
      this.reset()
      this.key = key
    }
    const mix = volcanoMix(state), profile = mix.profile
    const catastrophic = catastrophicEruption(state.kind, state.style)
    this.air.frequency.setTargetAtTime(mix.cutoff, this.context.currentTime, 0.1)
    const pressure = 0.65 + clamp(state.pressure / 280, 0, 1) * 0.35
    const gain = clamp(weight * profile.blast * pressure *
      (0.55 + state.intensity * 0.45) / Math.sqrt(1 + (state.distance / 4500) ** 2), 0, catastrophic ? 1.5 : 1.1)
    if (catastrophic) {
      this.blastStarted = when
      // Actual St. Helens pressure booms, reinforced by the synthesized close
      // fracture/air front; this distant recording is not a close-mic blast.
      if (this.recordings.blast) {
        this.shot('recordedBlast', 24, 2200, 5.2, gain * (this.recordings.impact ? 0.5 : 1.1), mix.pan, when, 0.004, 500, 0.65)
      }
      if (this.recordings.impact) {
        // The asset carries the complex attack, fracture and debris envelope.
        // Do not bury it beneath another full-strength synthetic explosion.
        this.shot('recordedImpact', 24, 6000, 7, gain * 1.65, mix.pan, when, 0.002, 1800)
        this.shot('deep', 23, 150, profile.tail, gain * 0.85,
          mix.pan, when + 0.08, 0.025, 85, 1.0)
        this.shot('brown', 28, 500, profile.tail * 0.85, gain * 0.35,
          clamp(mix.pan - 0.2, -1, 1), when + 0.7, 0.12, 110, 0.4)
        return
      }
      // Shock front, sustained pressure body, tearing gas release, then
      // rolling terrain reflections. A long exponential-only fade made the
      // old "five-second" blast effectively disappear after its first second.
      this.shot('pressure', 24, 900, 0.75, gain * 1.4, mix.pan, when, 0.001, 180)
      this.shot('pink', 32, 4200, 0.48, gain, mix.pan, when, 0.004, 650)
      this.shot('brown', 25, 320, profile.tail, gain * 1.45, mix.pan, when + 0.02, 0.02, 110, 1.35)
      this.shot('pink', 65, 1600, profile.tail * 0.72, gain * 0.95, mix.pan, when + 0.06, 0.06, 230, 1.8)
      this.shot('brown', 28, 600, profile.tail * 0.85, gain * 0.45,
        clamp(mix.pan - 0.24, -1, 1), when + 0.6, 0.1, 140, 0.5)
      this.shot('pink', 70, 950, profile.tail * 0.65, gain * 0.25,
        clamp(mix.pan + 0.28, -1, 1), when + 1.3, 0.15, 200, 0.4)
      // Uneven fracture fronts and secondary decompression overlap, rather
      // than sounding like a single filtered noise envelope or regular shots.
      for (const [delay, strength, cutoff] of [
        [0.075, 0.48, 3400], [0.21, 0.65, 2600], [0.46, 0.42, 1900],
      ]) {
        this.shot('pink', 100, cutoff, 0.35 + delay, gain * strength,
          mix.pan + (this.random() - 0.5) * 0.3, when + delay, 0.002, 380)
      }
      this.shot('pressure', 24, 600, 1.0, gain * 0.68, mix.pan, when + 0.24, 0.002, 110)
      this.shot('deep', 23, 150, profile.tail, gain * 0.65,
        mix.pan, when + 0.12, 0.035, 85, 0.75)
      return
    }
    if (state.kind === 'shield' && state.style === 'Hawaiian') {
      // A forceful gas breakout and bassy lava surge, distinct from a
      // stratovolcano's catastrophic ash explosion.
      this.shot('pressure', 25, 700, 0.8, gain * 0.9, mix.pan, when, 0.002, 140)
      this.shot('brown', 24, 380, 3.8, gain * 1.35, mix.pan, when + 0.025, 0.03, 110, 0.55)
      this.shot('pink', 75, 1900, 2.4, gain * 0.75, mix.pan, when + 0.04, 0.025, 450, 0.3)
      return
    }
    this.shot('pink', 32, profile.character === 'wet' ? 5200 : 2600, 0.65,
      gain * 0.72, mix.pan, when, 0.004, 450)
    this.shot('brown', 22, profile.rumbleHz * 3.5, profile.tail,
      gain * 0.95, mix.pan, when + 0.025, 0.025, profile.rumbleHz)
    this.shot('pink', 90, 1200, profile.tail * 0.65,
      gain * 0.32, mix.pan, when + 0.12, 0.08, 180)
    // Quiet, filtered terrain reflections/rolling tail, not an indoor reverb.
    this.shot('brown', 28, 500, profile.tail * 0.7,
      gain * 0.16, clamp(mix.pan - 0.28, -1, 1), when + 0.38, 0.09, 100)
    this.shot('pink', 60, 700, profile.tail * 0.5,
      gain * 0.07, clamp(mix.pan + 0.32, -1, 1), when + 0.83, 0.12, 160)
  }

  private shot(
    color: SourceColor | 'recordedBlast' | 'recordedImpact' | 'fracture', high: number, low: number, duration: number, level: number,
    pan: number, when: number, attack = 0.003, endLow = low, hold = 0,
  ) {
    if (level < 0.001 || this.voices.size >= 32 || this.disposed) return
    const source = this.context.createBufferSource()
    source.buffer = color==='fracture' ? this.recordings.fracture! : color === 'recordedImpact' ? this.recordings.impact!
      : color === 'recordedBlast' ? this.recordings.blast! : this.buffers[color]
    const recorded = color === 'recordedBlast' || color === 'recordedImpact' || color==='fracture'
    source.loop = color !== 'pressure' && !recorded
    source.playbackRate.value = color === 'recordedImpact' ? 0.80
      : color === 'recordedBlast' ? 0.88 : 0.82 + this.random() * 0.35
    if (color === 'recordedImpact') duration = source.buffer.length / source.buffer.sampleRate / source.playbackRate.value
    const hp = this.context.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = high
    const lp = this.context.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = color === 'brown' || color === 'deep' ? 0.85 : 0.5
    lp.frequency.setValueAtTime(low, when)
    if (hold > 0) lp.frequency.setValueAtTime(low, when + hold)
    lp.frequency.exponentialRampToValueAtTime(Math.max(high + 10, endLow), when + hold + duration)
    const gain = this.context.createGain()
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(level, when + attack)
    if (color === 'recordedImpact') {
      gain.gain.setValueAtTime(level, when + Math.max(attack, duration - 0.35))
      gain.gain.linearRampToValueAtTime(0, when + duration)
    } else if (hold > 0) {
      gain.gain.setValueAtTime(level, when + attack + hold)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level * 0.14), when + attack + hold + duration * 0.55)
    }
    if (color !== 'recordedImpact') gain.gain.exponentialRampToValueAtTime(0.0001, when + attack + hold + duration)
    const panner = this.context.createStereoPanner()
    panner.pan.value = clamp(pan, -1, 1)
    source.connect(hp).connect(lp).connect(gain).connect(panner).connect(this.air)
    const nodes = [source, hp, lp, gain, panner]
    const voice = { source, gain, nodes }
    this.voices.add(voice)
    source.onended = () => {
      for (const node of nodes) node.disconnect()
      this.voices.delete(voice)
    }
    source.start(when, color === 'pressure' || recorded ? 0 : this.random() * 6)
    source.stop(when + attack + hold + duration + 0.04)
  }

  reset() {
    const now = this.context.currentTime
    for (const bed of this.beds.values()) {
      const level = bed.gain.gain.value
      bed.gain.gain.cancelScheduledValues(now)
      bed.gain.gain.setValueAtTime(level, now)
      bed.gain.gain.setTargetAtTime(0, now, 0.035)
    }
    for (const bed of [this.recordedBed, this.recordedRumble, this.recordedRoar,this.rockfalls,this.fountains]) {
      if (!bed) continue
      const gain = bed.gain.gain
      const level = gain.value
      gain.cancelScheduledValues(now)
      gain.setValueAtTime(level, now)
      gain.setTargetAtTime(0, now, 0.035)
    }
    for (const voice of this.voices) {
      const level = voice.gain.gain.value
      voice.gain.gain.cancelScheduledValues(now)
      voice.gain.gain.setValueAtTime(level, now)
      voice.gain.gain.setTargetAtTime(0, now, 0.01)
      voice.source.stop(now + 0.04)
    }
    this.lastUpdate = -Infinity
    this.nextBreak=0
    this.quakeStarted=false
    this.nextPop = this.nextGravel = this.nextBurst = this.nextSteam = now + 0.3
    this.lastSurge = 0
    this.blastStarted = -Infinity
  }

  debug() { return { layers: this.beds.size, transients: this.voices.size, voice: this.key } }

  dispose() {
    if (this.disposed) return
    this.reset()
    this.disposed = true
    for (const bed of this.beds.values()) {
      bed.source.stop()
      for (const node of Object.values(bed)) node.disconnect()
    }
    this.beds.clear()
    for (const bed of [this.rockfalls,this.fountains]) {
      if (!bed) continue
      bed.source.stop()
      for (const node of Object.values(bed)) node.disconnect()
    }
    this.rockfalls=this.fountains=undefined
    if (this.recordedBed) {
      this.recordedBed.source.stop()
      for (const node of Object.values(this.recordedBed)) node.disconnect()
      this.recordedBed = null
    }
    if (this.recordedRumble) {
      this.recordedRumble.source.stop()
      for (const node of Object.values(this.recordedRumble)) node.disconnect()
      this.recordedRumble = null
    }
    if (this.recordedRoar) {
      this.recordedRoar.source.stop()
      for (const node of Object.values(this.recordedRoar)) node.disconnect()
      this.recordedRoar = null
    }
    this.recordings = {}
    for (const voice of this.voices) for (const node of voice.nodes) node.disconnect()
    this.voices.clear()
    this.air.disconnect()
    this.bus.disconnect()
  }
}
