import { describe, expect, it } from 'vitest'
import { laharDimensions, laharRouteSteps } from './lahar'

describe('snowmelt lahars', () => {
  it('uses a wider, longer runout envelope than a short narrow lava stream', () => {
    const lahar = laharDimensions(3000, 72, .8)
    expect(lahar.length).toBeGreaterThan(3000 * 2)
    expect(lahar.width).toBeGreaterThan(72 * 3)
    expect(laharDimensions(32000, 500, 1).length).toBeLessThanOrEqual(32000)
  })

  it('converges into a drainage valley without borrowing lava direction', () => {
    const height = (x: number, z: number) => 1000 - x * .1 + z * z * .003
    const steps = laharRouteSteps(height, { x: 0, z: 350 }, 5000)
    let next = steps.next()
    expect(next.done).toBe(false)
    while (!next.done) next = steps.next()
    const points = next.value
    expect(points.at(-1)!.x).toBeGreaterThan(3000)
    expect(Math.abs(points.at(-1)!.z)).toBeLessThan(80)
    for (let i = 1; i < points.length; i++) expect(points[i].y).toBeLessThan(points[i - 1].y)
  })

  it('ponds and spills through a shallow hollow instead of ending at the first small dip', () => {
    const height = (x: number, z: number) => 1000 - x * .02 -
      20 * Math.exp(-((x - 300) ** 2 + z * z) / 10000)
    const steps = laharRouteSteps(height, { x: 0, z: 0 }, 3000)
    let next = steps.next()
    while (!next.done) next = steps.next()
    expect(next.value.at(-1)!.x).toBeGreaterThan(2000)
  })
})
