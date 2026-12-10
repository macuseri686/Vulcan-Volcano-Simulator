import { describe, expect, it } from 'vitest'
import { chamberBodyGeometry, chamberFill, chamberHeave, magmaConduitGeometry, updateChamberBody } from './chamberGeometry'

describe('three-dimensional magma reservoir', () => {
  it('has a closed curved body and gains volume upwards, not by scaling a disc', () => {
    const geometry = chamberBodyGeometry()
    const volume = () => {
      const p = geometry.getAttribute('position'), index = geometry.index!
      let sum = 0
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2)
        sum += p.getX(a) * (p.getY(b) * p.getZ(c) - p.getZ(b) * p.getY(c)) +
          p.getY(a) * (p.getZ(b) * p.getX(c) - p.getX(b) * p.getZ(c)) +
          p.getZ(a) * (p.getX(b) * p.getY(c) - p.getY(b) * p.getX(c))
      }
      return Math.abs(sum / 6)
    }
    updateChamberBody(geometry, chamberFill(0.15), 2)
    const initialVolume = volume()
    updateChamberBody(geometry, chamberFill(0.75), 2)
    expect(volume()).toBeGreaterThan(initialVolume * 5)
    geometry.computeBoundingBox()
    const box = geometry.boundingBox!
    expect(box.min.y).toBeCloseTo(-1)
    expect(box.max.y - box.min.y).toBeGreaterThan(1.5)
    expect(box.max.z - box.min.z).toBeGreaterThan(1)
    // Cap and walls share their boundary; no separately floating lava plane.
    const p = geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true)
    }
    geometry.dispose()
  })

  it('physically heaves and bubbles over time while keeping the shore pinned', () => {
    expect(chamberHeave(1, 0, 4)).toBe(0)
    const geometry = chamberBodyGeometry()
    updateChamberBody(geometry, 0.2, 2)
    const before = Float32Array.from(geometry.getAttribute('position').array)
    updateChamberBody(geometry, 0.2, 4)
    const after = geometry.getAttribute('position').array
    let movement = 0
    for (let i = 1; i < after.length; i += 3) movement = Math.max(movement, Math.abs(after[i] - before[i]))
    expect(movement).toBeGreaterThan(0.03)
    expect(after[1]).toBe(before[1]) // Cavity floor does not bob up and down.
    geometry.dispose()
  })

  it('routes magma through a bent, varying-bore shaft rather than a straight tube', () => {
    const geometry = magmaConduitGeometry()
    const p = geometry.getAttribute('position'), uv = geometry.getAttribute('uv')
    const centres: number[] = [], radii: number[] = []
    for (let segment = 0; segment <= 80; segment++) {
      let x = 0, z = 0
      const start = segment * 15
      for (let j = 0; j < 14; j++) { x += p.getX(start + j) / 14; z += p.getZ(start + j) / 14 }
      centres.push(Math.hypot(x, z))
      radii.push(Math.hypot(p.getX(start) - x, p.getZ(start) - z))
      expect(uv.getX(start)).toBeCloseTo(segment / 80)
    }
    expect(Math.max(...centres)).toBeGreaterThan(0.12)
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.01)
    geometry.dispose()
  })
})
