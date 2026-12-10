import { clamp, smoothstep } from '../lib/noise'

export const STRATO_SPILL_ANGLES = [-120, -85, -50].map(degrees => degrees * Math.PI / 180)

/** A compact sampled cut following the breached crater floor, not a round bore. */
export function makeVentExcavation(radius: number, height: (x: number, z: number) => number, rotation = 0) {
  const cos = Math.cos(rotation), sin = Math.sin(rotation)
  const localHeight = (x: number, z: number) => height(x * cos - z * sin, x * sin + z * cos)
  const size = 129, extent = radius * 2.2, step = extent * 2 / (size - 1)
  const data = new Float32Array(size * size)
  const floor = localHeight(0, 0) - radius * 0.28
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = -extent + i * step, z = -extent + j * step
      // Remove the dome into the north breach while preserving the headwall.
      const q = Math.hypot(x / (radius * 0.56), (z + radius * 0.20) / (radius * 0.74))
      const edge = 1 - smoothstep(0.42, 1.16, q)
      // A shallow basin below the breached apron, not a plane sloping out of
      // the mountain (which cannot retain a lake at all).
      const bed = floor + (x * x + z * z) / (radius * 3.0) + z * 0.025
      let cut = 0
      let original: number | null = null
      const ground = () => original ?? (original = localHeight(x, z))
      if (edge > 0) cut = Math.max(0, ground() - bed) * edge
      // Three real notches share a spill elevation. Lower their beds rather
      // than overfilling the lake above the open crater's retaining lip.
      const r = Math.hypot(x, z)
      const channelEnd = 1 - smoothstep(radius * 1.55, radius * 2.1, r)
      if (channelEnd > 0 && r > radius * 0.10) {
        for (const angle of STRATO_SPILL_ANGLES) {
          const along = x * Math.cos(angle) + z * Math.sin(angle)
          if (along <= 0) continue
          const across = Math.abs(-x * Math.sin(angle) + z * Math.cos(angle))
          const width = radius * 0.12
          const channel = (1 - smoothstep(width * 0.45, width, across)) *
            smoothstep(radius * 0.10, radius * 0.28, r) * channelEnd
          if (channel <= 0) continue
          const channelBed = floor + radius * 0.05 - Math.max(0, r - radius * 0.45) * 0.18
          cut = Math.max(cut, Math.max(0, ground() - channelBed) * channel)
        }
      }
      data[j * size + i] = cut
    }
  }
  return {
    extent,
    depth(worldX: number, worldZ: number) {
      const x = worldX * cos + worldZ * sin, z = -worldX * sin + worldZ * cos
      if (Math.abs(x) >= extent || Math.abs(z) >= extent) return 0
      const fx = (x + extent) / step, fz = (z + extent) / step
      const i = clamp(Math.floor(fx), 0, size - 2), j = clamp(Math.floor(fz), 0, size - 2)
      const tx = fx - i, tz = fz - j
      const a = data[j * size + i], b = data[j * size + i + 1]
      const c = data[(j + 1) * size + i], d = data[(j + 1) * size + i + 1]
      return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz
    },
  }
}
