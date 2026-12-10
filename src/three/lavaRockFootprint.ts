import * as THREE from 'three'
import { smoothstep } from '../lib/noise'

/** Persistent world-space cover, independent of radial terrain vertex spacing. */
export class LavaRockFootprint {
  readonly data: Uint8Array
  readonly texture: THREE.DataTexture
  half = 1

  constructor(readonly size = 1024) {
    this.data = new Uint8Array(size * size)
    this.texture = new THREE.DataTexture(this.data, size, size, THREE.RedFormat)
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter
    this.texture.generateMipmaps = false
  }

  clear(half = this.half) {
    this.half = Math.max(1, half)
    this.data.fill(0)
    this.texture.needsUpdate = true
  }

  stampTriangle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number,
    ca = 1, cb = 1, cc = 1) {
    const scale = this.size / (this.half * 2)
    ax = (ax + this.half) * scale; az = (az + this.half) * scale
    bx = (bx + this.half) * scale; bz = (bz + this.half) * scale
    cx = (cx + this.half) * scale; cz = (cz + this.half) * scale
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
    if (Math.abs(d) < 1e-9) return false
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
    const x1 = Math.min(this.size - 1, Math.ceil(Math.max(ax, bx, cx)))
    const z0 = Math.max(0, Math.floor(Math.min(az, bz, cz)))
    const z1 = Math.min(this.size - 1, Math.ceil(Math.max(az, bz, cz)))
    let changed = false
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const wa = ((bz - cz) * (x + .5 - cx) + (cx - bx) * (z + .5 - cz)) / d
      const wb = ((cz - az) * (x + .5 - cx) + (ax - cx) * (z + .5 - cz)) / d
      const wc = 1 - wa - wb
      if (wa < -1e-5 || wb < -1e-5 || wc < -1e-5) continue
      // Same continuous edge coverage as the visible lava sheet.
      const coverage = Math.round(smoothstep(.15, .85, wa * ca + wb * cb + wc * cc) * 255)
      const i = z * this.size + x
      if (coverage > this.data[i]) { this.data[i] = coverage; changed = true }
    }
    return changed
  }

  stampDisc(x: number, z: number, radius: number) {
    const scale = this.size / (this.half * 2)
    const cx = (x + this.half) * scale, cz = (z + this.half) * scale
    const r = Math.max(1, radius * scale)
    let changed = false
    for (let iz = Math.max(0, Math.floor(cz - r)); iz <= Math.min(this.size - 1, Math.ceil(cz + r)); iz++)
      for (let ix = Math.max(0, Math.floor(cx - r)); ix <= Math.min(this.size - 1, Math.ceil(cx + r)); ix++) {
        const distance = Math.hypot(ix + .5 - cx, iz + .5 - cz) / r
        const heat = Math.round((1 - smoothstep(.2, 1, distance)) * 255)
        const i = iz * this.size + ix
        if (heat > this.data[i]) { this.data[i] = heat; changed = true }
      }
    return changed
  }

  dispose() { this.texture.dispose() }
}
