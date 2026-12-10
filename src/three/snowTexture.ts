import * as THREE from 'three'
import { fbm2, mulberry32 } from '../lib/noise'

/** Clean, tileable wind-packed snow with subtle sastrugi and no dark seams. */
export function makeSnowTexture(size = 512) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const rnd = mulberry32(421)
  const off = rnd() * 100

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size
      const ny = y / size
      // Broad drifts and fine wind ripples, both tileable.
      const drift = fbm2(nx * 5 + off, ny * 5 + off, 4, 2.07, 0.5, 421)
      const ripple = fbm2(nx * 17 + off * 2, ny * 17 + off * 2, 3, 2.11, 0.5, 423)
      const v = 0.88 + (drift - 0.5) * 0.10 + (ripple - 0.5) * 0.05
      const i = (y * size + x) * 4
      img.data[i] = Math.round(235 * v)
      img.data[i + 1] = Math.round(240 * v)
      img.data[i + 2] = Math.round(248 * v)
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 4
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}
