import { describe, expect, it } from 'vitest'
import { mulberry32 } from './noise'
import { GlassRain } from './glassRain'

describe('rain on the station glass', () => {
  it('keeps the live droplet population bounded during long storms', () => {
    const rain = new GlassRain(mulberry32(714))
    for (let i = 0; i < 3600; i++) rain.step(1 / 30, 1920, 1080, 1)
    expect(rain.drops.length).toBeGreaterThan(0)
    expect(rain.drops.length).toBeLessThanOrEqual(110)
    expect(rain.drops.every(d => d.radius <= 11.5)).toBe(true)
    expect(rain.drops.every(d => Number.isFinite(d.x + d.y + d.radius + d.speed))).toBe(true)
  })

  it('holds small beads in place, but gravity draws larger beads down', () => {
    const rain = new GlassRain()
    rain.drops.push(
      { x: 10, y: 10, radius: 3, speed: 0, age: 0, seed: 1 },
      { x: 80, y: 10, radius: 9, speed: 0, age: 0, seed: 2 },
    )
    rain.step(0.05, 100, 100, 0)
    expect(rain.drops[0].y).toBe(10)
    expect(rain.drops[1].y).toBeGreaterThan(10)
    expect(rain.drops[1].speed).toBeGreaterThan(0)
  })

  it('merges beads by area and releases the combined bead', () => {
    const rain = new GlassRain()
    rain.drops.push(
      { x: 50, y: 10, radius: 5, speed: 0, age: 0, seed: 1 },
      { x: 51, y: 10, radius: 5, speed: 0, age: 0, seed: 2 },
    )
    rain.step(0, 100, 100, 0)
    expect(rain.drops).toHaveLength(1)
    expect(rain.drops[0].radius).toBeCloseTo(Math.sqrt(50))
    rain.step(0.05, 100, 100, 0)
    expect(rain.drops[0].y).toBeGreaterThan(10)
  })

  it('evaporates the remaining beads after rain stops', () => {
    const rain = new GlassRain(mulberry32(714))
    for (let i = 0; i < 300; i++) rain.step(1 / 30, 800, 600, 1)
    for (let i = 0; i < 2100; i++) rain.step(1 / 30, 800, 600, 0)
    expect(rain.drops).toHaveLength(0)
  })

  it('respects reduced motion by stopping sliding and merging', () => {
    const rain = new GlassRain()
    rain.drops.push({ x: 50, y: 10, radius: 10, speed: 50, age: 0, seed: 1 })
    for (let i = 0; i < 100; i++) rain.step(1 / 30, 100, 100, 0, false)
    expect(rain.drops[0].x).toBe(50)
    expect(rain.drops[0].y).toBe(10)
  })

  it('does not leap across the viewport after a background-tab pause', () => {
    const rain = new GlassRain()
    rain.drops.push({ x: 50, y: 10, radius: 10, speed: 100, age: 0, seed: 1 })
    rain.step(30, 100, 1000, 1)
    expect(rain.drops[0].y).toBeLessThan(30)
    expect(rain.drops.length).toBeLessThan(5)
    rain.clear()
    expect(rain.drops).toHaveLength(0)
  })
})
