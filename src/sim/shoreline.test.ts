import { describe, expect, it } from 'vitest'
import { clipWetTriangle } from './shoreline'

describe('water boundary clipping', () => {
  it('interpolates a continuous boundary rather than drawing a square cell', () => {
    const result = clipWetTriangle([
      { x: 0, z: 0, value: 1 },
      { x: 10, z: 0, value: 0 },
      { x: 0, z: 10, value: 0 },
    ])
    expect(result.polygon).toHaveLength(3)
    expect(result.crossings).toEqual([
      { x: 5, z: 0, value: 0.5 },
      { x: 0, z: 5, value: 0.5 },
    ])
  })

  it('does not generate shoreline inside a fully wet or dry triangle', () => {
    const points = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 }]
    expect(clipWetTriangle(points.map((p) => ({ ...p, value: 1 }))).crossings).toHaveLength(0)
    expect(clipWetTriangle(points.map((p) => ({ ...p, value: 0 }))).polygon).toHaveLength(0)
  })
})
