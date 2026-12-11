import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { WeatherSystem, weatherCoordinate } from './weather'
import type { Terrain } from './terrain'

describe('weather lifecycle', () => {
  it('creates visible cloud-to-ground lightning and then clears it on fair weather', () => {
    const scene = new THREE.Scene(), weather = new WeatherSystem(scene)
    const terrain = { renderedHeight: () => 1200 } as unknown as Terrain
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 2000, 0)
    weather.setWeather('storm')
    weather.update(5, 5, camera, terrain, 1, new THREE.Vector2(1, 0), 900)
    expect(weather.flash).toBe(1)
    const bolt = scene.children.find(x => x instanceof THREE.LineSegments) as THREE.LineSegments
    expect(bolt.visible).toBe(true)
    expect(bolt.geometry.getAttribute('position').count).toBeGreaterThan(50)
    weather.setWeather('clear')
    expect(bolt.visible).toBe(false)
    expect(weather.flash).toBe(0)
    weather.dispose()
    expect(scene.children.length).toBe(0)
  })
  it('uses the same bounded precipitation geometry for rain and snow', () => {
    const scene = new THREE.Scene(), weather = new WeatherSystem(scene)
    const particles = scene.children.find(x => x instanceof THREE.Points) as THREE.Points
    const geometry = particles.geometry
    weather.setWeather('snow')
    expect(particles.visible).toBe(true)
    expect(geometry.getAttribute('position').count).toBe(72000)
    expect(particles.geometry.drawRange.count).toBe(72000)
    expect(particles.material.blending).toBe(THREE.NormalBlending)
    weather.setWeather('storm')
    expect(particles.geometry).toBe(geometry)
    expect(particles.geometry.drawRange.count).toBe(44000)
    weather.setWeather('fog')
    expect(particles.visible).toBe(false)
    weather.dispose()
  })

  it('keeps particles at the same world position across overlapping streaming cells', () => {
    const span = 3072
    let unchanged = 0
    for (let i = 0; i < 100; i++) {
      const before = weatherCoordinate(i / 100, 0, span, 75)
      const after = weatherCoordinate(i / 100, 512, span, 75)
      if (before >= -1024 && before < 1536) {
        expect(after).toBeCloseTo(before, 8)
        unchanged++
      }
    }
    expect(unchanged).toBeGreaterThan(80)
  })

  it('does not place precipitation relative to camera height or enforce large minimum dots', () => {
    const scene = new THREE.Scene(), weather = new WeatherSystem(scene)
    const particles = scene.children.find(x => x instanceof THREE.Points) as THREE.Points
    const material = particles.material as THREE.ShaderMaterial
    expect(material.vertexShader).toContain('forestGroundAt(p.xz)')
    expect(material.vertexShader).not.toContain('p += uCenter')
    expect(material.vertexShader).toContain('pixels*pixels')
    expect(material.depthTest).toBe(true)
    weather.dispose()
  })
})
