import { describe, expect, it } from 'vitest'
import { Terrain } from './terrain'

describe('eruption collision grid', () => {
  it('finishes a partially prepared survey on first contact without resampling earlier rows', () => {
    let samples=0
    const terrain=Object.assign(Object.create(Terrain.prototype),{
      grid:null,gridRow:0,blastDamage:0,
      analytic:(x:number,z:number)=>{samples++;return x*.5+z},
    })
    terrain.ensureGrid(2)
    expect(samples).toBe(512)
    expect(terrain.sampleGround(1200,3500)).toBeCloseTo(4100,2)
    terrain.ensureGrid(2)
    expect(samples).toBe(256*256)
  })
  it('updates cached heights by scar delta without rebaking the unchanged survey', () => {
    const grid = new Float32Array(256 * 256).fill(1000)
    const terrain = Object.assign(Object.create(Terrain.prototype), {
      grid, gridDamage: 0, blastDamage: 0, built: false, uniforms: {},
      type: { id: 'strato', profile: { crater: 500 } },
      scarHeight: (_x: number, _z: number, damage?: number): number =>
        -(damage ?? terrain.blastDamage) * 100,
    })
    terrain.setBlastDamage(0.5)
    expect(terrain.grid).toBe(grid)
    expect(grid[128 * 256 + 128]).toBe(950)
    expect(grid[0]).toBe(1000)
    terrain.setBlastDamage(0)
    expect(grid[128 * 256 + 128]).toBe(1000)
  })
})
