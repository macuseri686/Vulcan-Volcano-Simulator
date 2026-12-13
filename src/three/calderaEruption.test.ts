import { describe, expect, it, vi } from 'vitest'
import { VolcanoScene } from './VolcanoScene'
import { TYPE_BY_ID } from '../sim/data'

describe('caldera scene policy', () => {
  it('does not prewarm upward-ejected roof fragments or build a rim-fed lava lake', () => {
    const scene=Object.assign(Object.create(VolcanoScene.prototype),{
      type:TYPE_BY_ID.caldera, openingDamage:()=>.5,
      terrain:{blastDamageValue:0,prepareBlastField:vi.fn()},
      fragments:{prepare:vi.fn(),prepareStep:vi.fn()}, lava:{reset:vi.fn(),beginBuild:vi.fn()},
    })
    scene.prewarmBlast()
    expect(scene.terrain.prepareBlastField).toHaveBeenCalledWith(.5)
    expect(scene.fragments.prepare).not.toHaveBeenCalled()
    scene.buildLava()
    expect(scene.lava.reset).toHaveBeenCalled()
    expect(scene.lava.beginBuild).not.toHaveBeenCalled()
  })
  it('subsides over the eruption rather than instantaneously at the opening blast', () => {
    const scene=Object.assign(Object.create(VolcanoScene.prototype),{
      type:TYPE_BY_ID.caldera, erupT:9, erupDur:40,blastFired:true,preparingBlast:false,
      calderaCurrentsStarted:true,scarFinished:false,scarStart:0,scarTarget:.4,
      derived:{ashFactor:.8},params:{wind:20},
      lava:{prepareStep:vi.fn(),setReveal:vi.fn(),setHeat:vi.fn()},
      terrain:{setBlastDamage:vi.fn(),analytic:()=>1000,setAsh:vi.fn(),setHeat:vi.fn()},
      eruptionVents:()=>[],jet:{setVents:vi.fn()}, callbacks:{onProgress:vi.fn()},
      ash:{update:vi.fn()}, lightning:{}, buildLava:vi.fn(),
    })
    scene.updateEruption(.01)
    expect(scene.terrain.setBlastDamage.mock.calls[0][0]).toBe(0)
    scene.erupT=19
    scene.updateEruption(.01)
    expect(scene.terrain.setBlastDamage.mock.calls[1][0]).toBeGreaterThan(0)
    expect(scene.terrain.setBlastDamage.mock.calls[1][0]).toBeLessThan(.4)
    expect(scene.scarFinished).toBe(false)
    scene.erupT=30
    scene.updateEruption(.01)
    expect(scene.scarFinished).toBe(true)
    expect(scene.buildLava).toHaveBeenCalledTimes(1)
  })
})
