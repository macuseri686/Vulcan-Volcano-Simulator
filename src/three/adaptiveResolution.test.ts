import { describe, expect, it } from 'vitest'
import { AdaptiveResolution } from './adaptiveResolution'

function frames(controller: AdaptiveResolution, dt: number, count: number) {
  for (let i = 0; i < count; i++) controller.sample(dt)
}

describe('adaptive resolution', () => {
  it('responds to recurring hitches but not an isolated long frame', () => {
    const controller = new AdaptiveResolution()
    controller.sample(.3)
    frames(controller,1/60,103)
    expect(controller.scale).toBe(1)
    for (let i=0;i<6;i++) {
      frames(controller,1/60,18)
      controller.sample(.06)
    }
    expect(controller.scale).toBe(.9)
  })
  it('reduces sustained slow frames and recovers slowly', () => {
    const controller = new AdaptiveResolution()
    frames(controller, 1 / 30, 61)
    expect(controller.scale).toBe(0.9)
    frames(controller, 1 / 60, 121)
    expect(controller.scale).toBe(0.9)
    frames(controller, 1 / 60, 250)
    expect(controller.scale).toBe(1)
  })

  it('ignores isolated pauses and respects the minimum scale', () => {
    const controller = new AdaptiveResolution()
    controller.sample(1)
    expect(controller.scale).toBe(1)
    frames(controller, 1 / 30, 800)
    expect(controller.scale).toBe(0.7)
    controller.reset()
    expect(controller.scale).toBe(1)
  })
})
