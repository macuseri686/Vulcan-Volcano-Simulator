import { describe, expect, it } from 'vitest'
import { acousticDistance, eruptionVoice, VOLCANO_VOICES, volcanoMix, type VolcanoSoundState } from './volcanoSound'

export const soundingState = (patch: Partial<VolcanoSoundState> = {}): VolcanoSoundState => ({
  kind: 'strato', style: 'Plinian', phase: 'erupting', time: 20, progress: 0.5,
  intensity: 0.9, pressure: 160, lavaRate: 9, steam: 0.3, ash: 0.8,
  lava: 0.8, lahar: 0.65, waterContact: 0.2, distance: 6000, pan: 0,
  ...patch,
})

describe('physical volcano sound profiles', () => {
  it('gently bubbles and rumbles during chamber formation, without an eruption jet', () => {
    const mix = volcanoMix(soundingState({ phase: 'forming', progress: 0.5, lava: 0, intensity: 0 }))
    expect(mix.levels.rumble).toBeGreaterThan(0.25)
    expect(mix.levels.rumble).toBeLessThan(0.9)
    expect(mix.levels.lava).toBeGreaterThan(0.02)
    expect(mix.levels.jet).toBe(0)
    // Ash cloud and smoke plumes are audible during the build...
    expect(mix.levels.steam).toBeGreaterThan(0.05)
    expect(mix.levels.grit).toBeGreaterThan(0.02)
    // ...and silent when no smoke is on screen.
    const clear = volcanoMix(soundingState({ phase: 'forming', progress: 0.5, lava: 0, intensity: 0, steam: 0, waterContact:0 }))
    expect(clear.levels.steam).toBe(0)
    expect(clear.levels.grit).toBe(0)
    const shore=volcanoMix(soundingState({kind:'shield',phase:'forming',steam:0,waterContact:1}))
    expect(shore.levels.steam).toBeGreaterThan(.05)
    expect(volcanoMix(soundingState({ phase: 'forming', progress: 1 })).levels.rumble).toBe(0)
  })
  it('gives a shield a clearly audible gas breakout and ash-independent sustained roar', () => {
    const mix = volcanoMix(soundingState({ kind: 'shield', style: 'Hawaiian', ash: 0 }))
    expect(mix.profile.blast).toBeGreaterThan(0.7)
    expect(mix.levels.jet).toBeGreaterThan(0.15)
    expect(mix.levels.rumble).toBeGreaterThan(0.15)
    expect(mix.profile.blast).toBeLessThan(VOLCANO_VOICES.strato.blast)
  })
  it('gives all eight volcanoes different layer balances and timbres', () => {
    expect(Object.keys(VOLCANO_VOICES)).toHaveLength(8)
    expect(new Set(Object.values(VOLCANO_VOICES).map(v => JSON.stringify(v))).size).toBe(8)
    expect(VOLCANO_VOICES.shield.levels.lava).toBeGreaterThan(VOLCANO_VOICES.strato.levels.lava)
    expect(VOLCANO_VOICES.caldera.tail).toBeGreaterThan(VOLCANO_VOICES.cinder.tail)
    expect(VOLCANO_VOICES.dome.levels.grit).toBeGreaterThan(VOLCANO_VOICES.shield.levels.grit)
    expect(VOLCANO_VOICES.submarine.lowpass).toBeLessThan(1000)
    expect(VOLCANO_VOICES.maar.levels.lava).toBe(0)
  })

  it('sounds only flows and water contacts actually present in the scene', () => {
    const dry = volcanoMix(soundingState({ lahar: 0, lava: 0, waterContact: 0, steam: 0 }))
    expect(dry.levels.lahar).toBe(0)
    expect(dry.levels.lava).toBe(0)
    expect(dry.levels.steam).toBe(0)
    const wet = volcanoMix(soundingState())
    expect(wet.levels.lahar).toBeGreaterThan(0)
    expect(wet.levels.lava).toBeGreaterThan(0)
    expect(wet.levels.steam).toBeGreaterThan(0)
  })

  it('distinguishes steam explosions from fresh-magma fountains without mutating profiles', () => {
    const before = JSON.stringify(VOLCANO_VOICES)
    const steam = volcanoMix(soundingState({ style: 'Phreatic' }))
    expect(steam.levels.lava).toBe(0)
    expect(steam.profile.character).toBe('wet')
    const fountain = eruptionVoice('shield', 'Hawaiian')
    expect(fountain.levels.lava).toBeGreaterThan(fountain.levels.jet)
    expect(JSON.stringify(VOLCANO_VOICES)).toBe(before)
  })

  it('waits for the actual blast and releases sustained roar in the aftermath', () => {
    const waiting = volcanoMix(soundingState({ progress: -0.03 }))
    expect(waiting.eventActivity).toBe(0)
    expect(waiting.levels.jet).toBe(0)
    const tail = volcanoMix(soundingState({ phase: 'aftermath' }))
    expect(tail.levels.jet).toBe(0)
    expect(tail.levels.rumble).toBe(0)
    expect(tail.levels.lava).toBeGreaterThan(0)
    expect(Object.values(volcanoMix(soundingState({ phase: 'idle' })).levels).every(x => x === 0)).toBe(true)
  })

  it('attenuates distance and clamps spatial panning', () => {
    expect(acousticDistance(20000)).toBeLessThan(acousticDistance(2000))
    const near = volcanoMix(soundingState({ distance: 1000 }))
    const far = volcanoMix(soundingState({ distance: 20000, pan: 3 }))
    expect(far.levels.jet).toBeLessThan(near.levels.jet)
    expect(far.cutoff).toBeLessThan(near.cutoff)
    expect(far.pan).toBe(0.9)
  })
})
