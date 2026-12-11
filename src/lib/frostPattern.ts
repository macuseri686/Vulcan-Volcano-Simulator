import { mulberry32 } from './noise'
import type { GlassPanel } from './glassPanels'

export interface FrostBranch {
  points: { x: number; y: number }[]
  width: number
  opacity: number
}

/**
 * Hierarchical ice dendrites, not repeated fern sprites or noise contours.
 * Each curved midrib grows irregular side branches, which grow finer needles.
 * Yielding branches lets the texture bake stay within a small frame budget.
 */
export function* frostPattern(width: number, height: number, panels: GlassPanel[] = []): Generator<FrostBranch> {
  const random = mulberry32(94731)
  let count = 0
  function* branch(x: number, y: number, angle: number, length: number, depth: number, opacity: number): Generator<FrostBranch> {
    if (count++ >= 1500 || length < 1.4) return
    const points = [{ x, y }]
    const steps = depth === 0 ? 18 : depth === 1 ? 10 : 5
    const curve = (random() - 0.5) * (depth ? 0.6 : 1.2)
    const lean = (random() - 0.5) * 0.12
    const sides: { x: number; y: number; angle: number; length: number }[] = []
    // Side needles begin almost at the root, not partway up a bare midrib.
    let next = 0.02 + random() * 0.025
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      angle += curve / steps + (random() - 0.5) * 0.055
      x += Math.cos(angle) * length / steps
      y += Math.sin(angle) * length / steps
      points.push({ x, y })
      if (depth < 3 && t >= next && t < 0.94) {
        next += (depth === 0 ? 0.09 : 0.16) + random() * 0.06
        const size = length * (depth === 0 ? 0.38 : 0.32) *
          (1 - t) ** 0.55 * (0.7 + random() * 0.65)
        // Opposite branches are offset and asymmetric, not a comb.
        for (const side of [-1, 1]) if (random() > 0.08) {
          sides.push({
            x: x + Math.cos(angle) * side * length * 0.014,
            y: y + Math.sin(angle) * side * length * 0.014,
            angle: angle + side * (0.58 + random() * 0.48) + lean,
            length: size * (0.7 + random() * 0.6),
          })
        }
      }
    }
    yield { points, width: depth === 0 ? 1.1 + random() * 0.4 : depth === 1 ? 0.85 : depth === 2 ? 0.55 : 0.4, opacity }
    for (const child of sides) {
      yield* branch(child.x, child.y, child.angle, child.length, depth + 1, opacity * (0.87 + random() * 0.09))
    }
  }

  function* edge(x: number, y: number, dx: number, dy: number, size: number, direction: number, strength: number): Generator<FrostBranch> {
    let distance = -12
    while (distance < size) {
      // Dense colonies separated by gaps, never a regularly spaced row.
      const colony = random()
      const cornerDistance = Math.max(0, Math.min(distance, size - distance))
      const corner = Math.exp(-cornerDistance / Math.min(230, size * 0.25))
      const cornerScale = 0.45 + corner * 0.55
      const length = (38 + random() ** 1.4 * 165) * strength * cornerScale
      const rootX = x + dx * distance
      const rootY = y + dy * distance
      count = 0
      // A dense little colony at the glass seam supports the taller fronds.
      // Its fine lateral branches fill the root instead of thickening stems.
      for (let i = 0; i < 4; i++) {
        yield* branch(rootX + dx * (random() - 0.5) * 10, rootY + dy * (random() - 0.5) * 10,
          direction + (random() - 0.5) * 2.5, (12 + random() * 34) * strength * cornerScale, 1, 0.7 + random() * 0.25)
      }
      yield* branch(rootX, rootY, direction + (random() - 0.5) * 1.65, length, 0, 0.5 + random() * 0.3)
      if (colony > 0.55) {
        yield* branch(rootX + dx * 9, rootY + dy * 9, direction + (random() - 0.5) * 2.4,
          length * (0.35 + random() * 0.55), 0, 0.45 + random() * 0.3)
      }
      distance += 9 + random() ** 2 * 40 + (colony < 0.12 ? 35 : 0)
    }
  }

  yield* edge(0, 0, 1, 0, width, Math.PI / 2, 1)
  yield* edge(width, 0, 0, 1, height, Math.PI, 1)
  yield* edge(width, height, -1, 0, width, -Math.PI / 2, 1)
  yield* edge(0, height, 0, -1, height, 0, 1)
  for (const p of panels) {
    const x = p.left * width, y = p.top * height
    const w = (p.right - p.left) * width, h = (p.bottom - p.top) * height
    yield* edge(x, y, 1, 0, w, -Math.PI / 2, 0.55)
    yield* edge(x + w, y, 0, 1, h, 0, 0.55)
    yield* edge(x + w, y + h, -1, 0, w, Math.PI / 2, 0.55)
    yield* edge(x, y + h, 0, -1, h, Math.PI, 0.55)
  }
}
