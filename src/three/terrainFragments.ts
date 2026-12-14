import * as THREE from 'three'
import { mulberry32 } from '../lib/noise'
import type { Terrain } from './terrain'
import { excavatedChunkSteps } from './excavation'

/** Eject exactly the surface volume removed from the vent during this blast. */
export class TerrainFragments {
  private pieces: { mesh: THREE.Mesh; velocity: THREE.Vector3; spin: THREE.Vector3 }[] = []
  private time = -1
  private preparation: ReturnType<typeof excavatedChunkSteps> | null = null
  private preparedTerrain: Terrain | null = null
  private preparedDamage = -1
  private preparedRevision = -1
  private random = mulberry32(3019)
  private readonly material = new THREE.MeshStandardMaterial({ color: 0x554f49, roughness: 1 })
  private readonly uploadOnly = new THREE.MeshBasicMaterial({visible:false})
  private staged = 0
  get warmupMaterial() { return this.material }

  constructor(private scene: THREE.Scene) {}

  prepare(terrain: Terrain, damage: number) {
    // Idempotent per (terrain, revision, damage): the idle-phase prewarm and
    // the eruption trigger can both call this without regenerating chunks.
    if (this.preparedTerrain === terrain && this.preparedDamage === damage &&
      this.preparedRevision === terrain.revision) return
    this.stop()
    this.preparedTerrain = terrain
    this.preparedDamage = damage
    this.preparedRevision = terrain.revision
    this.random = mulberry32(3019)
    const radius = terrain.excavationRadius
    this.preparation = excavatedChunkSteps(
      terrain.iterateSurfaceTriangles(-radius, -radius, radius, radius),
      (x, z) => terrain.removedDepth(x, z, damage), Math.min(160, radius / 2.5),
    )
  }

  get ready() { return this.preparedTerrain !== null && this.preparation === null }

  prepareStep(budgetMs = 3) {
    const deadline = performance.now() + budgetMs
    while (this.preparation) {
      const next = this.preparation.next()
      if (next.done) { this.preparation = null; break }
      if (next.value) {
        const { geometry, centre } = next.value
        const random = this.random
        const mesh = new THREE.Mesh(geometry, this.material)
        mesh.visible = false
        mesh.castShadow = true
        mesh.receiveShadow = true
        mesh.position.copy(centre)
        // Start unrotated: top faces initially fit the missing terrain exactly.
        const fan = Math.atan2(centre.z, centre.x) + (random() - 0.5) * 0.35
        const speed = 170 + random() * 330
        const velocity = new THREE.Vector3(Math.cos(fan) * speed, 350 + random() * 450, Math.sin(fan) * speed)
        const spin = new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5)
        this.pieces.push({ mesh, velocity, spin })
        this.scene.add(mesh)
      }
      if (performance.now() >= deadline) break
    }
  }

  /** Let Three upload new batches on their preparation frames. Invisible
   * materials skip drawing, and no fragment casts a shadow until launch. */
  stagePrepared() {
    if (this.time>=0) return
    while (this.staged<this.pieces.length) {
      const mesh=this.pieces[this.staged++].mesh
      mesh.material=this.uploadOnly
      mesh.castShadow=mesh.frustumCulled=false
      mesh.visible=true
    }
  }

  start(terrain: Terrain, damage: number) {
    // Normal scene playback prepares these over earlier frames. Keep the
    // synchronous path for standalone callers and diagnostic tools.
    if (this.preparedTerrain !== terrain || this.preparedDamage !== damage) this.prepare(terrain, damage)
    while (this.preparation) this.prepareStep()
    for (const { mesh } of this.pieces) {
      mesh.material=this.material
      mesh.castShadow=mesh.frustumCulled=mesh.visible=true
    }
    this.time = 0
  }

  update(dt: number) {
    if (this.time < 0) return
    this.time += dt
    for (const piece of this.pieces) {
      piece.velocity.y -= 260 * dt
      piece.mesh.position.addScaledVector(piece.velocity, dt)
      piece.mesh.rotation.x += piece.spin.x * dt
      piece.mesh.rotation.y += piece.spin.y * dt
      piece.mesh.rotation.z += piece.spin.z * dt
      if (this.time > 2.8) piece.mesh.scale.setScalar(Math.max(0, (3.6 - this.time) / 0.8))
    }
    if (this.time >= 3.6) this.stop()
  }

  stop() {
    this.preparation?.return()
    this.preparation = null
    this.preparedTerrain = null
    this.preparedDamage = -1
    this.preparedRevision = -1
    for (const { mesh } of this.pieces) {
      this.scene.remove(mesh)
      mesh.geometry.dispose()
    }
    this.pieces = []
    this.staged = 0
    this.time = -1
  }

  dispose() { this.stop(); this.uploadOnly.dispose(); this.material.dispose() }
}
