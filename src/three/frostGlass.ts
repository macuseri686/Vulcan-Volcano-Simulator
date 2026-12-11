import * as THREE from 'three'
import type { GlassPanel } from '../lib/glassPanels'
import { frostPattern } from '../lib/frostPattern'

/** A detailed static ice mask, baked incrementally only on layout changes.
 * Fine recursively branching needles give real fern-frost silhouettes.
 */
export class FrostGlass {
  private canvas = document.createElement('canvas')
  private bake = document.createElement('canvas')
  private context = this.bake.getContext('2d')!
  readonly texture = new THREE.CanvasTexture(this.canvas)
  private width = 1
  private height = 1
  private scale = 1
  private panels: GlassPanel[] = []
  private layout = ''
  private dirty = true
  private preparation: ReturnType<typeof frostPattern> | null = null

  get ready() { return !this.dirty && this.preparation === null }

  constructor() {
    this.texture.generateMipmaps = false
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter
  }

  setSize(width: number, height: number) {
    if (width === this.width && height === this.height) return
    this.width = width
    this.height = height
    this.scale = Math.min(1, 2048 / width, 1280 / height)
    this.bake.width = Math.max(1, Math.round(width * this.scale))
    this.bake.height = Math.max(1, Math.round(height * this.scale))
    this.dirty = true
  }

  setPanels(panels: GlassPanel[]) {
    const layout = JSON.stringify(panels)
    if (layout === this.layout) return
    this.layout = layout
    this.panels = panels.map(p => ({ ...p }))
    this.dirty = true
  }

  update() {
    const ctx = this.context
    if (this.dirty) {
      this.preparation?.return(undefined)
      this.preparation = frostPattern(this.width, this.height, this.panels)
      ctx.clearRect(0, 0, this.bake.width, this.bake.height)
      this.dirty = false
    }
    if (!this.preparation) return
    const deadline = performance.now() + 2
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    let count = 0
    while (this.preparation) {
      const next = this.preparation.next()
      if (next.done) { this.preparation = null; break }
      const b = next.value
      ctx.strokeStyle = `rgba(255,255,255,${b.opacity})`
      ctx.lineWidth = b.width
      ctx.beginPath()
      ctx.moveTo(b.points[0].x, b.points[0].y)
      for (let i = 1; i < b.points.length; i++) ctx.lineTo(b.points[i].x, b.points[i].y)
      ctx.stroke()
      if (++count % 32 === 0 && performance.now() >= deadline) break
    }
    ctx.resetTransform()
    // Publish atomically: never show the perimeter traversal of the bake.
    // The weather layer starts its fade only after the complete mask is ready.
    if (!this.preparation) {
      // The placeholder may already have GPU storage. Reallocate it before
      // publishing a differently sized mask instead of sub-uploading into
      // the old allocation.
      if (this.canvas.width !== this.bake.width || this.canvas.height !== this.bake.height) this.texture.dispose()
      this.canvas.width = this.bake.width
      this.canvas.height = this.bake.height
      this.canvas.getContext('2d')!.drawImage(this.bake, 0, 0)
      this.texture.needsUpdate = true
    }
  }

  dispose() { this.preparation?.return(undefined); this.texture.dispose() }
}
