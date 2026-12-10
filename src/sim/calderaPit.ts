import { clamp, smoothstep } from '../lib/noise'
import type { VolcanoType } from './data'

/** A post-blast collapse pit on the near-side floor, well inside the caldera rim. */
export function calderaPit(type: VolcanoType) {
  const angle = type.camera.azimuth * Math.PI / 180
  const offset = type.profile.crater * 0.56
  return {
    x: Math.cos(angle) * offset, z: Math.sin(angle) * offset,
    radius: type.profile.crater * 0.42, depth: type.profile.height * 0.55,
  }
}

export function calderaPitDepth(type: VolcanoType, x: number, z: number, damage: number) {
  const pit = calderaPit(type)
  const dx = x - pit.x, dz = z - pit.z
  const angle = Math.atan2(dz, dx)
  const edge = 1 + 0.045 * Math.sin(angle * 3 + 0.8) + 0.025 * Math.sin(angle * 7)
  const q = Math.hypot(dx, dz / 0.86) / (pit.radius * edge)
  return pit.depth * (1 - smoothstep(0.32, 1, q)) * clamp(damage / 0.4, 0, 1)
}
