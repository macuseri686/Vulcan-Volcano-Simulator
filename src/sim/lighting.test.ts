import { describe, expect, it } from 'vitest'
import { lavaRadiance, solarLighting, WEATHER } from './lighting'

describe('24-hour irradiance', () => {
  it('puts the sun below the horizon at midnight, above it at noon', () => {
    expect(solarLighting(0).elevation).toBe(-48)
    expect(solarLighting(0).daylight).toBe(0)
    expect(solarLighting(12).elevation).toBe(48)
    expect(solarLighting(12).daylight).toBe(1)
  })
  it('wraps hours without discontinuities at midnight', () => {
    expect(solarLighting(24)).toEqual(solarLighting(0))
    expect(solarLighting(-1)).toEqual(solarLighting(23))
    expect(solarLighting(NaN)).toEqual(solarLighting(12))
    expect(Math.abs(solarLighting(23.999).daylight - solarLighting(.001).daylight)).toBeLessThan(.001)
  })
  it('keeps sunrise and sunset gradual', () => {
    expect(solarLighting(5.5).daylight).toBeLessThan(solarLighting(6).daylight)
    expect(solarLighting(6).daylight).toBeLessThan(solarLighting(6.5).daylight)
    expect(solarLighting(18.5).daylight).toBeLessThan(solarLighting(18).daylight)
  })
})

describe('thermal emission', () => {
  it('loses most visible output between 1100 and 800 Celsius', () => {
    const hot = lavaRadiance((1100 - 500) / 640)
    const cool = lavaRadiance((800 - 500) / 640)
    expect(hot.celsius).toBe(1100)
    expect(cool.power).toBeLessThan(hot.power * .08)
  })
  it('is dark when cold and increases monotonically with temperature', () => {
    expect(lavaRadiance(0).power).toBe(0)
    for (let heat = .1; heat < 1; heat += .1)
      expect(lavaRadiance(heat + .1).power).toBeGreaterThanOrEqual(lavaRadiance(heat).power)
    expect(lavaRadiance(1, 1170).power).toBeGreaterThan(lavaRadiance(1, 960).power)
  })
  it('separates fair weather, fog and precipitation', () => {
    expect(WEATHER.clear.precipitation).toBe(0)
    expect(WEATHER.fog.precipitation).toBe(0)
    expect(WEATHER.snow.precipitation).toBe(1)
    expect(WEATHER.storm.precipitation).toBe(1)
    expect(WEATHER.fog.density).toBeGreaterThan(WEATHER.clear.density)
  })
})
