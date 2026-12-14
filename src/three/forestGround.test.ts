import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { Terrain } from './terrain'
import { Forest } from './forest'
import { forestCanGrow } from './forestGround'
import { TERRAIN_RINGS, TERRAIN_SEGMENTS, terrainRingRadius } from './terrainLayout'
import { LavaRockFootprint } from './lavaRockFootprint'
import { TYPE_BY_ID } from '../sim/data'
import { calderaBoundaryPoint } from '../sim/calderaSequence'

describe('forest roots on the rendered surface', () => {
  it('clears trees in arrival order inside the lahar and restores them on reset', () => {
    const times=new THREE.InstancedBufferAttribute(new Float32Array(4),1)
    const geometry=new THREE.BufferGeometry().setAttribute('aInundation',times)
    const stands=new Float32Array([50,120,0,1, 50,180,0,1, 90,120,0,1, 50,201,0,1])
    const forest=Object.assign(Object.create(Forest.prototype),{
      chunks:[{mesh:{geometry},stands}],flooded:new Set(),mudTime:{value:0},
    })
    const channel=new Float32Array([30,0,100,70,0,100, 30,0,200,70,0,200])
    const route=forest.inundate(channel,2,new Float32Array([0,5]),1)
    while(!route.next().done) { /* finish the survey */ }
    expect([...times.array]).toEqual([2,5,0,0])
    forest.clearMud()
    expect([...times.array]).toEqual([0,0,0,0])
    geometry.dispose()
  })
  it('removes caldera floor trees even where collapse returns ground to its original elevation', () => {
    const points=[calderaBoundaryPoint(2500,.5,.7),calderaBoundaryPoint(2500,2,1.08),
      calderaBoundaryPoint(2500,.5,1.8)]
    const geometry=new THREE.BufferGeometry()
    const source=new Float32Array([.3,0,0,.7,.3,0,0,.7,.3,0,0,.7])
    geometry.setAttribute('aSplat',new THREE.Float32BufferAttribute(source.slice(),4))
    geometry.setAttribute('aExtra',new THREE.Float32BufferAttribute(new Float32Array(6),2))
    geometry.setAttribute('aShelter',new THREE.Float32BufferAttribute(new Float32Array(3),1))
    const data=new Float32Array(12)
    const terrain=Object.assign(Object.create(Terrain.prototype),{
      type:TYPE_BY_ID.caldera,geometry,uniforms:{},snowProgress:1,
      splat0:source,splat1:new Float32Array([.4,.6,0,0,.4,.6,0,0,.4,.6,0,0]),extra0:new Float32Array(6),extra1:new Float32Array(6),
      shelter0:new Float32Array(3),shelter1:new Float32Array(3),rockDistance:new Float32Array(3).fill(2),
      rockBoundary:new Float32Array(3).fill(1),rockRefuge:new Float32Array(3),volY:new Float32Array(3),
      positions:new Float32Array(9),baseY:new Float32Array(3),skirt:new Float32Array(3),
      xs:Float32Array.from(points,p=>p.x),zs:Float32Array.from(points,p=>p.z),
      forestSurfaceData:data,lavaRock:new Uint8Array(3),
    })
    for(const progress of [.4,.7,1]) {
      terrain.splatRange(0,3,progress)
      expect(forestCanGrow(data[1],data[2])).toBe(progress<.59)
      expect(forestCanGrow(data[5],data[6])).toBe(progress<.59)
      expect(forestCanGrow(data[9],data[10])).toBe(true)
      if(progress===1) {
        // Zero net uplift must not leave a bare stripe through the ash.
        expect(geometry.attributes.aSplat.getY(1)).toBeCloseTo(.6)
        expect(geometry.attributes.aSplat.getY(2)).toBe(0)
      }
    }
    geometry.dispose()
  })
  it('uses the same sloping triangles for root heights and local habitat, including the seam', () => {
    const count = (TERRAIN_RINGS + 1) * TERRAIN_SEGMENTS
    const xs = new Float32Array(count), zs = new Float32Array(count)
    const positions = new Float32Array(count * 3), splat = new Float32Array(count * 4)
    for (let ring = 0; ring <= TERRAIN_RINGS; ring++) {
      const r = terrainRingRadius(ring)
      for (let sector = 0; sector < TERRAIN_SEGMENTS; sector++) {
        const i = ring * TERRAIN_SEGMENTS + sector
        const a = sector / TERRAIN_SEGMENTS * Math.PI * 2
        const x = Math.cos(a) * r, z = Math.sin(a) * r
        xs[i] = x; zs[i] = z
        positions.set([x, 900 + .3 * x - .2 * z, z], i * 3)
        splat.set([.2, 0, .03, .7], i * 4)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4))
    const terrain = Object.assign(Object.create(Terrain.prototype), { xs, zs, positions, geometry }) as Terrain
    for (const [x, z] of [[700, -35], [-700, -35], [8000, 3000], [15000, -.001]]) {
      expect(terrain.renderedHeight(x, z)).toBeCloseTo(900 + .3 * x - .2 * z, 2)
      const surface = terrain.forestSurfaceAt(x, z)
      expect(surface.vegetation).toBeCloseTo(.7, 5)
      expect(forestCanGrow(surface.vegetation, surface.snow)).toBe(true)
    }
    // Turning only a local patch to bare rock removes trees there; the green
    // side survives regardless of its distance from the centre.
    for (let i = 0; i < count; i++) if (xs[i] > 0) splat[i * 4 + 3] = .01
    const rocky = terrain.forestSurfaceAt(700, -35)
    const forest = terrain.forestSurfaceAt(-700, -35)
    expect(forestCanGrow(rocky.vegetation, rocky.snow)).toBe(false)
    expect(forestCanGrow(forest.vegetation, forest.snow)).toBe(true)
    geometry.dispose()
  })

  it('updates tree-root texture heights on formation frames without rebuilding instances', () => {
    const i = TERRAIN_SEGMENTS * 3 + 7
    const count = i + 1
    const positions = new Float32Array(count * 3)
    const data = new Float32Array(count * 4)
    const texture = new THREE.DataTexture(data, TERRAIN_SEGMENTS, 4, THREE.RGBAFormat, THREE.FloatType)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const terrain = Object.assign(Object.create(Terrain.prototype), {
      built: true, uniforms: {}, positions, geometry, edifice: [i],
      baseY: new Float32Array(count).fill(500), skirt: new Float32Array(count),
      xs: new Float32Array(count), zs: new Float32Array(count),
      forestSurfaceData: data, forestSurfaceTexture: texture, forestFullUpload: false,
      frameHeight: (_i: number, p: number) => 100 * p, scarHeight: () => 0,
      splatW: .5, normalTick: 0,
    }) as Terrain
    terrain.setProgress(.5)
    expect(positions[i * 3 + 1]).toBe(550)
    expect(data[i * 4]).toBe(550)
    expect(texture.updateRanges).toEqual([{ start: TERRAIN_SEGMENTS * 3 * 4, count: TERRAIN_SEGMENTS * 4 }])
    texture.dispose()
    geometry.dispose()
  })

  it('queues legal single-row GL uploads when several surface rows change', () => {
    const texture = new THREE.DataTexture(new Float32Array(TERRAIN_SEGMENTS * 16 * 4),
      TERRAIN_SEGMENTS, 16, THREE.RGBAFormat, THREE.FloatType)
    const terrain = Object.assign(Object.create(Terrain.prototype), {
      forestSurfaceTexture: texture, forestFullUpload: false,
      edifice: [TERRAIN_SEGMENTS * 3 + 7, TERRAIN_SEGMENTS * 5 + 10],
    }) as { uploadForestHeights(): void }
    terrain.uploadForestHeights()
    expect(texture.updateRanges).toEqual([3, 4, 5].map(row =>
      ({ start: row * TERRAIN_SEGMENTS * 4, count: TERRAIN_SEGMENTS * 4 })))
    // These are the exact x/width calculations used by Three's upload path.
    // The previous multi-row range exceeded the image width and failed WebGL.
    for (const range of texture.updateRanges) {
      const x = Math.floor(range.start / 4) % TERRAIN_SEGMENTS
      const width = Math.ceil(range.count / 4)
      expect(x + width).toBeLessThanOrEqual(TERRAIN_SEGMENTS)
    }
    texture.dispose()
  })

  it('uses a full upload for a growing edifice and preserves pending full cover updates', () => {
    const texture = new THREE.DataTexture(new Float32Array(TERRAIN_SEGMENTS * 16 * 4),
      TERRAIN_SEGMENTS, 16, THREE.RGBAFormat, THREE.FloatType)
    const terrain = Object.assign(Object.create(Terrain.prototype), {
      forestSurfaceTexture: texture, forestFullUpload: false,
      edifice: [TERRAIN_SEGMENTS, TERRAIN_SEGMENTS * 14],
    }) as { uploadForestHeights(): void; forestFullUpload: boolean; edifice: number[] }
    texture.addUpdateRange(TERRAIN_SEGMENTS * 4, TERRAIN_SEGMENTS * 4)
    terrain.uploadForestHeights()
    expect(texture.updateRanges).toEqual([]) // Three uploads the whole image
    expect(terrain.forestFullUpload).toBe(true)
    terrain.edifice = [TERRAIN_SEGMENTS * 3]
    terrain.uploadForestHeights()
    expect(texture.updateRanges).toEqual([]) // don't narrow an unflushed full upload
    texture.dispose()
  })

  it('keeps lava-covered ground stone through cover refreshes and final settlement, until reset', () => {
    const count = (TERRAIN_RINGS + 1) * TERRAIN_SEGMENTS
    const burned = TERRAIN_SEGMENTS * 3 + 7, untouched = burned + 2
    const source = new Float32Array(count * 4)
    for (const id of [burned, untouched]) source.set([.1, 0, .2, .7], id * 4)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('aSplat', new THREE.Float32BufferAttribute(source.slice(), 4))
    geometry.setAttribute('aExtra', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2))
    geometry.setAttribute('aShelter', new THREE.Float32BufferAttribute(new Float32Array(count), 1))
    const data = new Float32Array(count * 4), texture = new THREE.DataTexture(data, TERRAIN_SEGMENTS, TERRAIN_RINGS + 1)
    const lavaFootprint = new LavaRockFootprint(32)
    lavaFootprint.clear(100)
    const terrain = Object.assign(Object.create(Terrain.prototype), {
      geometry, uniforms: {}, lavaRock: new Uint8Array(count),
      splat0: source, splat1: source.slice(), extra0: new Float32Array(count * 2), extra1: new Float32Array(count * 2),
      shelter0: new Float32Array(count), shelter1: new Float32Array(count),
      rockDistance: new Float32Array(count).fill(2), rockBoundary: new Float32Array(count).fill(1),
      rockRefuge: new Float32Array(count), volY: new Float32Array(count),
      positions: new Float32Array(count * 3), baseY: new Float32Array(count), skirt: new Float32Array(count),
      forestSurfaceData: data, forestSurfaceTexture: texture, snowProgress: 1,
      lavaFootprint,
      lavaHeatMap: new LavaRockFootprint(32),
    }) as { markLavaRockVertices(ids: number[]): void; markLavaRockGeometry(g: THREE.BufferGeometry, ids: number[]): void; writeSplat(p: number): void; resetDeposits(): void }
    terrain.markLavaRockVertices([burned])
    const flow = new THREE.BufferGeometry()
    flow.setAttribute('position', new THREE.Float32BufferAttribute([-60, 0, -60, 60, 0, -60, 0, 0, 60], 3))
    terrain.markLavaRockGeometry(flow, [0])
    terrain.writeSplat(1)
    const cover = geometry.getAttribute('aSplat')
    // Keep the underlying material guide unchanged. The per-pixel lava mask,
    // not a quantized vertex override, supplies the permanent stone colour.
    expect(cover.getW(burned)).toBeCloseTo(.7)
    expect(lavaFootprint.data.some(v => v === 255)).toBe(true)
    expect(data[burned * 4 + 1]).toBe(0)
    expect(cover.getW(untouched)).toBeCloseTo(.7)
    terrain.resetDeposits()
    terrain.writeSplat(0)
    expect(cover.getW(burned)).toBeCloseTo(.7)
    expect(lavaFootprint.data.every(v => v === 0)).toBe(true)
    texture.dispose(); geometry.dispose(); flow.dispose(); lavaFootprint.dispose()
  })
})
