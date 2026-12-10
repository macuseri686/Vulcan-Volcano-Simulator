import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { LavaSystem } from './lava'
import type { EnvironmentDef } from '../sim/data'

describe('crater spill routing', () => {
  it('does not fold the spill back into the excavated vent', () => {
    const fields = Object.create(LavaSystem.prototype) as {
      terrain: { analytic: (x: number, z: number) => number; renderedHeight: (x: number, z: number) => number }
      craterRadius: number
      route: (p: THREE.Vector3, length: number, angle: number, random: () => number,
        env: EnvironmentDef, kind: string) => THREE.Vector3[]
    }
    const height = (x: number, z: number) => -1000 * Math.exp(-(x * x + z * z) / 500000)
    fields.terrain = { analytic: height, renderedHeight: height }
    fields.craterRadius = 470
    const points = fields.route(new THREE.Vector3(220, height(220, 0), 0), 400, 0, () => 0.5,
      { id: 'route-test', water: false, seaLevel: -2000 } as EnvironmentDef, 'strato')
    expect(points.length).toBeGreaterThan(8)
    for (let i = 1; i < points.length; i++)
      expect(Math.hypot(points[i].x, points[i].z)).toBeGreaterThan(Math.hypot(points[i - 1].x, points[i - 1].z))
  })
})
