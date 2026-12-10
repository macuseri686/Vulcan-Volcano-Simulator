import { describe, expect, it, vi } from 'vitest'
import { VolcanoScene } from './VolcanoScene'

describe('eruption startup frame budget', () => {
  it('continues rendering the approach rather than forcing unfinished ejecta at blast time', () => {
    const scene = Object.assign(Object.create(VolcanoScene.prototype), {
      erupT: -0.01, erupDur: 40, blastFired: false, preparingBlast: true,
      scarFinished: true, derived: { ashFactor: 0.8 },
      params: { wind: 20 },
      fragments: { ready: false, prepareStep: vi.fn() },
      lava: { prepareStep: vi.fn(), setReveal: vi.fn(), setHeat: vi.fn() },
      terrain: { setAsh: vi.fn(), setHeat: vi.fn() },
      callbacks: { onProgress: vi.fn() }, ash: { update: vi.fn() },
      lightning: {}, openBlast: vi.fn(),
    })
    scene.updateEruption(0.05)
    expect(scene.fragments.prepareStep).toHaveBeenCalledWith(3)
    expect(scene.erupT).toBeLessThan(0)
    expect(scene.openBlast).not.toHaveBeenCalled()
    scene.fragments.ready = true
    scene.updateEruption(0.05)
    expect(scene.openBlast).toHaveBeenCalledTimes(1)
    scene.updateEruption(0.05)
    expect(scene.openBlast).toHaveBeenCalledTimes(1)
  })
})
