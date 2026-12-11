import { describe, expect, it } from 'vitest'
import { RainGlass } from './rainGlass'

// Weather easing is independent of canvas drawing. A dry glass mock lets us
// verify frost buildup/thaw without a DOM or a WebGL context.
function glass() {
  return Object.assign(Object.create(RainGlass.prototype), {
    target: 0, wet: 0, frostTarget: 0, frost: 0, painted: false,
    ice: { ready: true, update() {} },
    uniforms: { uGlassWet: { value: 0 }, uGlassFrost: { value: 0 } },
  })
}

describe('weather glass frost', () => {
  it('builds gradually only during snowfall, without spawning raindrops', () => {
    const g = glass()
    g.setWeather('snow')
    g.update(0.1)
    expect(g.target).toBe(0)
    expect(g.uniforms.uGlassWet.value).toBe(0)
    expect(g.uniforms.uGlassFrost.value).toBeGreaterThan(0)
    expect(g.uniforms.uGlassFrost.value).toBeLessThan(0.1)
    for (let i = 0; i < 150; i++) g.update(0.1)
    expect(g.uniforms.uGlassFrost.value).toBeGreaterThan(0.99)
  })

  it.each(['clear', 'fog'] as const)('thaws smoothly and fully in %s weather', weather => {
    const g = glass()
    g.setWeather('snow')
    for (let i = 0; i < 150; i++) g.update(0.1)
    const before = g.uniforms.uGlassFrost.value
    g.setWeather(weather)
    g.update(0.1)
    expect(g.uniforms.uGlassFrost.value).toBeLessThan(before)
    expect(g.uniforms.uGlassFrost.value).toBeGreaterThan(0.8)
    for (let i = 0; i < 150; i++) g.update(0.1)
    expect(g.uniforms.uGlassFrost.value).toBe(0)
  })

  it('switches between rain and frost targets without popping the ice away', () => {
    const g = glass()
    g.setWeather('snow')
    for (let i = 0; i < 100; i++) g.update(0.1)
    const before = g.uniforms.uGlassFrost.value
    g.setWeather('storm')
    expect(g.target).toBe(1)
    expect(g.frostTarget).toBe(0)
    expect(g.uniforms.uGlassFrost.value).toBe(before)
    g.setWeather('snow')
    expect(g.target).toBe(0)
    expect(g.frostTarget).toBe(1)
  })

  it('waits for the entire frost mask before starting the fade', () => {
    const g = glass()
    g.ice.ready = false
    g.setWeather('snow')
    for (let i = 0; i < 50; i++) g.update(0.1)
    expect(g.uniforms.uGlassFrost.value).toBe(0)
    g.ice.ready = true
    g.update(0.1)
    expect(g.uniforms.uGlassFrost.value).toBeGreaterThan(0)
    expect(g.uniforms.uGlassFrost.value).toBeLessThan(0.1)
  })
})
