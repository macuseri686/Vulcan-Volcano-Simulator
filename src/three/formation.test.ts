import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { FORMATION_EVENTS, FORMATION_STAGES, eventProgress, formationKeyframes, formationReservoir } from '../sim/formation'
import { TYPE_BY_ID, VOLCANO_TYPES } from '../sim/data'
import { Terrain } from './terrain'
import { FormationSystem } from './formation'
import { flowLifecycle, displayedFlowLifecycle, formationLayerOrder, spillRoute, lavaEpisodes, poolFootprint, poolSurfaceState, poolSupportedHeight, poolFeeder, formationSheetSize, sheetFootprint, sampleFootprint, lavaFumeRate, LAVA_LAYER_SECONDS } from './formationFlow'
import { FORMATION_SECONDS } from '../sim/timing'
import { formationRockCover } from './formationCover'

const kinds = ['strato', 'shield', 'cinder', 'caldera', 'dome', 'submarine', 'fissure', 'maar'] as const

describe('formation processes', () => {
  it('uses different source clocks for all eight volcano types', () => {
    for (const kind of kinds) {
      expect(FORMATION_EVENTS[kind].length).toBeGreaterThan(0)
      expect(FORMATION_STAGES[kind].length).toBeGreaterThan(1)
      expect(FORMATION_EVENTS[kind].every(e => e.start >= 0 && e.end <= 1 && e.end > e.start)).toBe(true)
      expect(formationKeyframes(kind).every((t, i, a) => !i || t > a[i - 1])).toBe(true)
    }
    expect(FORMATION_EVENTS.strato.filter(e => e.process === 'tephra').length).toBe(3)
    expect(FORMATION_EVENTS.strato.filter(e => e.process === 'lava').length).toBe(3)
    expect(FORMATION_EVENTS.caldera.some(e => e.process === 'collapse')).toBe(true)
    expect(FORMATION_EVENTS.maar.every(e => e.process === 'steam-blast')).toBe(true)
    expect(FORMATION_EVENTS.submarine.every(e => e.process === 'pillow')).toBe(true)
  })

  it('empties the chamber during caldera collapse and refills it afterwards', () => {
    expect(formationReservoir('caldera', 0)).toBe(1)
    expect(formationReservoir('caldera', .62)).toBeLessThan(.2)
    expect(formationReservoir('caldera', 1)).toBeCloseTo(.52)
    expect(formationReservoir('strato', 1)).toBeCloseTo(.88)
  })
})

describe('formation renderer', () => {
  it('uses the live terrain for caldera collapse without floating roof wedges or lava sheets', () => {
    const terrain={
      resetDeposits: vi.fn(), renderedHeight: ()=>1000, progressValue:.7,
    }
    const system=new FormationSystem(terrain as unknown as Terrain)
    system.start(TYPE_BY_ID.caldera, {water:false,seaLevel:0} as never)
    for(const p of [.58,.62,.7,.82,.9]) system.update(p,.05,p*40,1200)
    expect(system.group.children.filter(o=>o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh))).toHaveLength(0)
    system.finish()
    system.dispose()
  })
  it('uses a finite flat normal and clips pools only after derivative-based shading', () => {
    const texture = new THREE.DataTexture()
    const system = Object.assign(Object.create(FormationSystem.prototype), {
      type: TYPE_BY_ID.strato, env:{water:false}, group: new THREE.Group(),
      terrain: { renderedHeight: () => 0, forestSurfaceTexture: texture },
    }) as { makePool: (event: ReturnType<typeof lavaEpisodes>[number]) => {
      mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    } }
    const { mesh } = system.makePool(lavaEpisodes('strato')[0])
    const fragment = mesh.material.fragmentShader
    expect(mesh.material.uniforms.uRadiance.value).toBe(1)
    expect(mesh.material.uniforms.uDaylight.value).toBe(1)
    expect(mesh.material.uniforms.uTemperature.value).toBe(1140)
    expect(fragment).toContain('vec3 n = vec3(0.0, 1.0, 0.0);')
    expect(fragment).not.toContain('if (uLake > 0.5) {')
    expect(fragment.indexOf('float support=')).toBeGreaterThan(fragment.indexOf('fwidth(veinField)'))
    expect(fragment).not.toContain('if(uPonded>.99')
    expect(fragment).not.toContain('smoothstep(uLevel-1.5,uLevel+1.5,bed)')
    expect(fragment).toContain('float alpha=uFade*support*edge;')
    expect(fragment).toContain('edge*=smoothstep(.15,.85,vCoverage);')
    expect(mesh.material.polygonOffset).toBe(true)
    expect(mesh.material.polygonOffsetUnits).toBeLessThan(0)
    expect(fragment).toContain('pow(max(0.0, 1.0 - abs(dot(view, n))), 3.0)')
    mesh.geometry.dispose(); mesh.material.dispose(); texture.dispose()
  })

  it('smooths footprint samples across cell borders and emits fumes only while hot', () => {
    const cells = new Uint8Array([1, 0, 1, 0])
    expect(sampleFootprint(cells, 2, .25, .5)).toBeCloseTo(.75)
    expect(sampleFootprint(cells, 2, .5, .5)).toBeCloseTo(.5)
    expect(sampleFootprint(cells, 2, .75, .5)).toBeCloseTo(.25)
    expect(lavaFumeRate(1, 1, true)).toBeGreaterThan(0)
    expect(lavaFumeRate(0, 1, true)).toBe(0)
    expect(lavaFumeRate(1, 0, true)).toBe(0)
    expect(lavaFumeRate(1, .5, false)).toBeLessThan(lavaFumeRate(1, 1, false))
  })

  it('sources lava fumes from the revealed flank, not just the central vent', () => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([1000, 0, 10, 2000, 0, 20, 3000, 0, 30], 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([.5, .1, .5, .3, .5, .9], 2))
    const puffs: { x: number; fume: boolean }[] = []
    const system = Object.assign(Object.create(FormationSystem.prototype), {
      puffs, env:{water:false}, random: () => .4, terrain: { renderedHeight: () => 500 },
    }) as { emitLavaFume(flow: unknown): void }
    system.emitLavaFume({ mesh: { geometry }, u: { uReveal: { value: .5 } } })
    expect(puffs).toHaveLength(1)
    expect(puffs[0].x).toBe(2000)
    expect(puffs[0].fume).toBe(true)
    geometry.dispose()
  })

  it('emits shoreline steam only after lava reaches a wet edge and stops as land rises',()=>{
    const position=new THREE.Float32BufferAttribute([200,5,0,220,-5,0],3)
    const reveal={value:.3}
    const system=Object.assign(Object.create(FormationSystem.prototype),{
      type:TYPE_BY_ID.shield,
      terrain:{geometry:{attributes:{position}}},env:{water:true,seaLevel:0},
      flows:[{mesh:{visible:true},u:{uHeat:{value:1},uReveal:reveal},rockSamples:[{id:0,arrival:.5}]}],
      contacts:[],shoreClock:0,steamBudget:0,puffs:[],random:()=>.5,
    })
    system.updateShoreSteam(.2)
    expect(system.puffs).toHaveLength(0)
    reveal.value=.8
    system.updateShoreSteam(.2)
    expect(system.puffs[0]).toMatchObject({steam:true,x:209.5})
    const count=system.puffs.length
    position.setY(1,3)
    system.updateShoreSteam(.2)
    expect(system.puffs).toHaveLength(count)
  })

  it('turns displaced formation ground to rock early without clearing natural forest', () => {
    expect(formationRockCover(0, 500)).toBe(0)
    expect(formationRockCover(.1, 500)).toBeGreaterThan(.5)
    expect(formationRockCover(.16, 500)).toBe(1)
    expect(formationRockCover(.5, 2, .5)).toBe(0)
    expect(formationRockCover(1, 0, 2)).toBe(0)
  })

  it('starts rock at a small vent and expands without a green central island', () => {
    expect(formationRockCover(.025, 0, 0)).toBe(1)
    expect(formationRockCover(.1, 500, .2)).toBe(0)
    expect(formationRockCover(.2, 500, .3)).toBe(0)
    expect(formationRockCover(.5, 500, .2)).toBe(1)
    expect(formationRockCover(.8, 500, .35)).toBe(1)
    expect(formationRockCover(.8, 0, .6)).toBe(0)
  })

  it('keeps a smaller irregular final edge with vegetated valley refuges', () => {
    expect(formationRockCover(1, 1000, .8, 1.2)).toBe(0)
    const ridge = formationRockCover(1, 400, .4, 1.15, 0)
    const valley = formationRockCover(1, 400, .4, .72, .85)
    expect(ridge).toBeGreaterThan(.9)
    expect(valley).toBeLessThan(.15)
    expect(formationRockCover(1, 400, .5, .72)).toBe(0)
    expect(formationRockCover(1, 400, .5, 1.15)).toBeGreaterThan(.9)
  })

  it('feeds a pool through a downhill channel before spreading through connected cells', () => {
    const path = poolFeeder((x, z) => -x + z * z * .001, { x: 0, z: 0 }, 300)
    expect(path.length).toBeGreaterThan(5)
    for (let i = 1; i < path.length; i++) expect(path[i].x).toBeGreaterThan(path[i - 1].x)
    const footprint = poolFootprint(() => 0, path[path.length - 1], 100, 8)
    const mid = Math.floor(footprint.n / 2), center = mid * footprint.n + mid
    expect(footprint.arrival[center]).toBe(0)
    expect(footprint.arrival[center + 1]).toBeGreaterThan(0)
    expect(footprint.arrival[center + 8]).toBeGreaterThan(footprint.arrival[center + 1])
    expect(footprint.arrival[center + 16]).toBeLessThan(1)
  })

  it('makes later emplacement substantially longer and wider across the face', () => {
    const early = formationSheetSize(.15, 4600)
    const late = formationSheetSize(.75, 4600)
    expect(late.reach).toBeGreaterThan(early.reach * 2.2)
    expect(late.width).toBeGreaterThan(early.width * 2)
    const route = [{ x: 0, z: 0 }, { x: 1000, z: 0 }, { x: 2000, z: 0 }]
    const { footprint } = sheetFootprint((x, z) => -x * .5 + Math.abs(z) * .1, route, 400)
    let far = 0, wide = 0, count = 0
    for (let i = 0; i < footprint.cells.length; i++) if (footprint.cells[i]) {
      const p = footprint.point(i)
      far = Math.max(far, p.x); wide = Math.max(wide, Math.abs(p.z)); count++
      expect(Number.isFinite(footprint.arrival[i])).toBe(true)
    }
    expect(far).toBeGreaterThan(1900)
    expect(wide).toBeGreaterThan(300)
    expect(count).toBeGreaterThan(200)
  })

  it('keeps later sheets inside the volcano instead of extending into the surrounding landscape', () => {
    for (const p of [.15, .4, .75, 1]) {
      const size = formationSheetSize(p, 4600)
      expect(size.reach + size.width).toBeLessThan(4600 * .75)
    }
  })

  it('starts delayed geometry hot and gives it a complete visible cooling cycle', () => {
    const clock = {}
    const start = .1, end = start + 7.5 / FORMATION_SECONDS
    const first = displayedFlowLifecycle(start, end, .8, 100, clock)
    expect(first.heat).toBe(1)
    expect(first.reveal).toBe(0)
    expect(first.fade).toBe(0)
    expect(displayedFlowLifecycle(start, end, .81, 101, clock).heat).toBe(1)
    expect(displayedFlowLifecycle(start, end, .82, 103, clock).reveal).toBeCloseTo(1)
    const cooled = displayedFlowLifecycle(start, end, .9, 105.5, clock)
    expect(cooled.heat).toBeCloseTo(0)
    expect(cooled.fade).toBe(1)
  })

  it('always draws newer lava over older crust regardless of camera depth sorting', () => {
    const events = lavaEpisodes('strato')
    for (let i = 1; i < events.length; i++) {
      expect(formationLayerOrder(events[i].start)).toBeGreaterThan(formationLayerOrder(events[i - 1].start, true))
      expect(formationLayerOrder(events[i].start, true)).toBeGreaterThan(formationLayerOrder(events[i].start))
      expect(formationLayerOrder(events[i].start, true)).toBeLessThan(3)
    }
  })

  it('never suspends shallow pools above a descending mouth wall, including partial ponding', () => {
    for (const bed of [0, 20, 100, -500]) for (const ponded of [0, .2, .5, .995, 1]) {
      const surface = poolSupportedHeight(bed, 100, ponded, 6)
      expect(surface - bed).toBeGreaterThanOrEqual(1)
      expect(surface - bed).toBeLessThanOrEqual(7)
      expect(Number.isFinite(surface)).toBe(true)
    }
  })

  it('has continuous onset and an extended black-crust fade between batches', () => {
    const start = .1, end = .2
    expect(flowLifecycle(start, end, start).fade).toBe(0)
    expect(flowLifecycle(start, end, start + .001).fade).toBeLessThan(.02)
    expect(flowLifecycle(start, end, end).heat).toBe(0)
    expect(flowLifecycle(start, end, end).fade).toBe(1)
    expect(flowLifecycle(start, end, end + .02).fade).toBeGreaterThan(0)
    expect(flowLifecycle(start, end, end + .045).fade).toBe(0)
  })

  it('drapes uncontained batches instead of suspending a disc above the flank', () => {
    const height = (x: number) => 100 - Math.abs(x)
    const surface = poolSurfaceState(height, { x: 0, z: 0 },
      [{ x: 0, z: 0 }, { x: 50, z: 0 }, { x: 100, z: 0 }], 32, 1)
    expect(surface.ponded).toBe(0)
    expect(surface.level).toBe(100)
  })

  it('caps a retained pool below its spill saddle and follows live changes', () => {
    let rim = 12
    const height = (x: number) => x === 10 ? rim : 0
    const outlet = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 20, z: 0 }]
    const full = poolSurfaceState(height, outlet[0], outlet, 32, 1)
    expect(full.level).toBe(11)
    expect(full.ponded).toBe(1)
    rim = 0
    const breached = poolSurfaceState(height, outlet[0], outlet, 32, 1)
    expect(breached.ponded).toBe(0)
    expect(breached.level).toBe(0)
  })

  it('uses many shallow early batches before allowing longer late runs', () => {
    for (const kind of ['strato', 'shield', 'fissure'] as const) {
      const episodes = lavaEpisodes(kind)
      const sources = FORMATION_EVENTS[kind].filter(e => e.process === 'lava')
      expect(episodes.length).toBeGreaterThanOrEqual(sources.length + 3)
      expect(episodes.filter(e => e.start < .5).every(e => e.pooling)).toBe(true)
      expect(episodes.filter(e => e.pooling).length).toBeGreaterThan(episodes.filter(e => !e.pooling).length)
      expect(episodes.every(e => e.end <= 1 && e.end > e.start)).toBe(true)
    }
    for (const kind of ['cinder', 'maar', 'dome', 'caldera'] as const) expect(lavaEpisodes(kind)).toEqual([])
    const overflows=lavaEpisodes('submarine')
    expect(overflows.length).toBeGreaterThan(1)
    expect(overflows.every(e=>!e.pooling && e.start>.65 && e.end<=1)).toBe(true)
    expect(lavaEpisodes('strato').some(e => !e.pooling && e.start > .5)).toBe(true)
  })

  it('gives every batch seconds to spread, cool and hold black before its fade', () => {
    const { spread, cool, black, fade } = LAVA_LAYER_SECONDS
    expect(spread).toBeGreaterThanOrEqual(3)
    expect(cool).toBeGreaterThanOrEqual(2.5)
    expect(black).toBeGreaterThanOrEqual(2)
    expect(fade).toBeGreaterThanOrEqual(3)
    for (const kind of ['strato', 'shield', 'fissure', 'caldera'] as const) {
      const episodes = lavaEpisodes(kind)
      for (let i = 0; i < episodes.length; i++) {
        const e = episodes[i]
        const at = (seconds: number) => flowLifecycle(e.start, e.end, e.start + seconds / FORMATION_SECONDS)
        expect(at(spread).reveal).toBeCloseTo(1)
        expect(at(spread).heat).toBeCloseTo(1)
        expect(at(spread + cool).heat).toBeCloseTo(0)
        expect(at(spread + cool + black - .01).fade).toBe(1)
        expect(at(spread + cool + black + fade / 2).fade).toBeCloseTo(.5)
        expect(at(spread + cool + black + fade).fade).toBeCloseTo(0)
        if (i + 1 < episodes.length) {
          const next = episodes[i + 1].start
          expect((next - e.start) * FORMATION_SECONDS).toBeGreaterThan(spread + cool + 1)
          expect(flowLifecycle(e.start, e.end, next).heat).toBe(0)
          expect(flowLifecycle(e.start, e.end, next).fade).toBeGreaterThan(.9)
        }
      }
    }
  })

  it('keeps a shallow pool connected to its source without crossing a high barrier', () => {
    const footprint = poolFootprint((x) => Math.abs(x - 25) < 4 ? 100 : 0,
      { x: 0, z: 0 }, 100, 8)
    let filled = 0
    for (let i = 0; i < footprint.cells.length; i++) if (footprint.cells[i]) {
      filled++
      expect(footprint.point(i).x).toBeLessThan(25)
    }
    expect(filled).toBeGreaterThan(100)
  })

  it('commits deposits once without freezing the cooling overlay below growing ground', () => {
    const count = 12
    const positions = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      positions[i * 3] = i
      positions[i * 3 + 2] = 3
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const uniforms = { uFrozen: { value: 0 }, uLift: { value: 4 }, uReveal: { value: 0 }, uHeat: { value: 1 }, uTime: { value: 0 }, uFade: { value: 1 } }
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: '', fragmentShader: '' })
    const mesh = new THREE.Mesh(geometry, material)
    const addDeposit = vi.fn()
    const system = Object.assign(Object.create(FormationSystem.prototype), {
      type: TYPE_BY_ID.shield, env: {}, terrain: { renderedHeight: (x: number) => x * 2, addDeposit },
      group: new THREE.Group(), random: () => .5, budgets: [0], particles: [], puffs: [],
      // Pre-built so this test isolates freeze behaviour rather than lazy creation.
      lavaBuilt: FORMATION_EVENTS.shield.map(() => true),
      flows: [{ mesh, event: FORMATION_EVENTS.shield[0], u: uniforms, frozen: false, center: [{ x: 0, z: 3 }, { x: 1, z: 3 }] }],
      roof: [], extrusions: [], groundwater: null,
      smoke: { geometry: { setDrawRange: vi.fn() } },
      addPuff: vi.fn(), updateClasts: vi.fn(), updatePuffs: vi.fn(),
    }) as FormationSystem
    const event = FORMATION_EVENTS.shield[0]
    system.update(event.start + .001, 0, 0, 1)
    expect(mesh.visible).toBe(false) // first display frame starts with zero alpha
    expect(uniforms.uReveal.value).toBe(0)
    const duration = (event.end - event.start) * FORMATION_SECONDS
    system.update((event.start + event.end) / 2, 0, duration / 2, 1)
    expect(addDeposit).toHaveBeenCalledTimes(2)
    expect(addDeposit.mock.calls[0][2]).toBeGreaterThan(0)
    expect(addDeposit.mock.calls[0][2]).toBeLessThan(9)
    const heatBeforeFinish = uniforms.uHeat.value
    system.finish()
    expect(uniforms.uHeat.value).toBe(heatBeforeFinish)
    system.update(event.end, 0, duration, 1)
    expect(uniforms.uFrozen.value).toBe(0)
    expect(uniforms.uFade.value).toBe(1)
    // Freezing a stream deposits bounded relief beneath it (one splat per centreline point).
    expect(addDeposit).toHaveBeenCalledTimes(4)
    system.update(.5, 0, duration + 4, 1)
    expect(uniforms.uHeat.value).toBe(0)
    expect(addDeposit).toHaveBeenCalledTimes(4)
    // The cooled stream then dissolves into the ground rather than lingering.
    system.update(event.end + .4, 0, duration + 8, 1)
    expect(mesh.visible).toBe(false)
    geometry.dispose(); material.dispose()
  })

  it('finishes advancing before cooling, holds black, and only then fades for every episode', () => {
    for (const events of Object.values(FORMATION_EVENTS)) for (const event of events.filter(e => e.process === 'lava')) {
      const at = (t: number) => flowLifecycle(event.start, event.end, event.start + (event.end - event.start) * t)
      expect(at(.4).reveal).toBeCloseTo(1)
      expect(at(.4).heat).toBeCloseTo(1)
      expect(at(.8).heat).toBe(0)
      expect(at(.8).fade).toBe(1)
      expect(at(.93).fade).toBe(1)
      expect(at(1).fade).toBeCloseTo(1)
      expect(flowLifecycle(event.start, event.end, Math.min(1, event.end + .046)).fade).toBe(0)
    }
  })

  it('routes downhill without forcing outward motion across a ridge', () => {
    const path = spillRoute((x, z) => -x + Math.abs(z) * 3, { x: 0, z: 0 }, 1000)
    expect(path.at(-1)!.x).toBeGreaterThan(900)
    expect(path.every(p => Math.abs(p.z) < 1)).toBe(true)
    for (let i = 1; i < path.length; i++) expect(path[i].x).toBeGreaterThan(path[i - 1].x)
  })

  it('selects the low spill in a crater rather than the opposite high lip', () => {
    const bed = (x: number, z: number) => {
      const r = Math.hypot(x, z)
      return r > 200 && r < 400 ? (x > 0 && Math.abs(z) < 80 ? 20 : 200) : 0
    }
    const path = spillRoute(bed, { x: 0, z: 0 }, 1000)
    expect(Math.max(...path.map(p => bed(p.x, p.z)))).toBe(20)
  })
})
