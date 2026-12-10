import { clamp } from '../lib/noise'

export function laharDimensions(lavaLength: number, lavaWidth: number, snow: number) {
  return {
    length: clamp(Math.max(12000, lavaLength * 2.2 + snow * 3000), 12000, 30000),
    width: clamp(Math.max(300, lavaWidth * 3 + snow * 220), 300, 1100),
  }
}

/** Find a nearby low spill when a water-rich surge ponds in a shallow hollow.
 * Allow a bounded hydraulic head, not a forced radial push across a ridge. */
function* drainageSpillSteps(height: (x: number, z: number) => number,
  origin: { x: number; y: number; z: number }, step: number) {
  const n = 25, mid = 12, count = n * n, source = mid * n + mid
  const point = (i: number) => ({ x: origin.x + (i % n - mid) * step,
    z: origin.z + (Math.floor(i / n) - mid) * step })
  const bed = new Float64Array(count), cost = new Float64Array(count).fill(Infinity)
  const distance = new Float64Array(count).fill(Infinity)
  const parent = new Int32Array(count).fill(-1), done = new Uint8Array(count)
  for (let i = 0; i < count; i++) { const p = point(i); bed[i] = height(p.x, p.z) }
  cost[source] = origin.y; distance[source] = 0
  let target = -1, fallback = -1
  for (let iteration = 0; iteration < count; iteration++) {
    if (iteration % 32 === 0) yield
    let id = -1
    for (let i = 0; i < count; i++) if (!done[i] &&
      (id < 0 || cost[i] < cost[id] || cost[i] === cost[id] && distance[i] < distance[id])) id = i
    // A lahar can overtop a shallow lip, but not climb the mountain again.
    if (id < 0 || cost[id] > origin.y + 60) break
    done[id] = 1
    const x = id % n, z = Math.floor(id / n), p = point(id)
    if (x === 0 || z === 0 || x === n - 1 || z === n - 1) {
      const dx = (x - mid) / mid, dz = (z - mid) / mid
      if (fallback < 0) fallback = id
      if (height(p.x + dx * step, p.z + dz * step) < bed[id] - .1) { target = id; break }
    }
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, nz = z + dz
      if ((!dx && !dz) || nx < 0 || nz < 0 || nx >= n || nz >= n) continue
      const next = nz * n + nx
      const c = Math.max(cost[id], bed[next]), d = distance[id] + Math.hypot(dx, dz)
      if (!done[next] && (c < cost[next] || c === cost[next] && d < distance[next])) {
        cost[next] = c; distance[next] = d; parent[next] = id
      }
    }
  }
  // If every boundary cell is still enclosed, follow the lowest rim reached:
  // the flow ponds and spills at the weakest point rather than vanishing.
  if (target < 0) target = fallback
  const points = []
  for (let i = target; i >= 0; i = parent[i]) points.push({ ...point(i), y: bed[i] })
  return points.reverse()
}

/** Water-rich debris follows drainage, not lava's outward-biased routing.
 * Bounded, incremental descent; it may cross a shallow rise or pond and spill,
 * but stops at the coast or when it can no longer make progress. */
export function* laharRouteSteps(height: (x: number, z: number) => number,
  start: { x: number; z: number }, maxLength: number, seaLevel = -Infinity) {
  const points = [{ ...start, y: height(start.x, start.z) }]
  const step = 70
  let dx = 0, dz = 0, travelled = 0, climbed = 0, spills = 0
  // Prevent a lahar from following a circular valley around the edifice for
  // kilometre after kilometre. It may bend, but not retrace its own track.
  const seen = new Set<string>()
  const cell = (x: number, z: number) => `${Math.round(x / 45)},${Math.round(z / 45)}`
  seen.add(cell(start.x, start.z))
  for (let i = 0; i < 700 && travelled < maxLength; i++) {
    if (i % 8 === 0) yield
    const p = points[points.length - 1]
    if (p.y <= seaLevel) break
    let best: { x: number; y: number; z: number } | null = null, score = -Infinity
    const hasHeading = dx !== 0 || dz !== 0
    for (let j = 0; j < 24; j++) {
      const angle = j / 24 * Math.PI * 2, nx = Math.cos(angle), nz = Math.sin(angle)
      const x = p.x + nx * step, z = p.z + nz * step, y = height(x, z)
      if (seen.has(cell(x, z))) continue
      const descent = (p.y - y) / step
      const heading = hasHeading ? nx * dx + nz * dz : 0
      // Do not fold the flow back over itself. If every forward path is
      // blocked, pond and spill instead of oscillating across a low lip.
      if (hasHeading && heading < -0.15) continue
      // Keep forward momentum and tolerate a small obstructing rise so a gully
      // with a perched boulder field does not terminate the whole lahar.
      const candidate = descent + .02 * heading
      if (y < p.y + 4 && candidate > score) { best = { x, y, z }; score = candidate }
    }
    if (!best || climbed > 30) {
      if (spills++ >= 4) break
      const spill = yield* drainageSpillSteps(height, p, step)
      if (spill.length < 2) break
      for (const next of spill.slice(1)) {
        const previous = points[points.length - 1]
        travelled += Math.hypot(next.x - previous.x, next.z - previous.z)
        seen.add(cell(next.x, next.z))
        points.push(next)
        if (travelled >= maxLength || next.y <= seaLevel) break
      }
      const end = points[points.length - 1], before = points[points.length - 2]
      const length = Math.hypot(end.x - before.x, end.z - before.z) || 1
      dx = (end.x - before.x) / length; dz = (end.z - before.z) / length
      climbed = 0
      continue
    }
    const rise = best.y - p.y
    if (rise > 0) climbed += rise
    else climbed = Math.max(0, climbed + rise * .4)
    dx = (best.x - p.x) / step; dz = (best.z - p.z) / step
    seen.add(cell(best.x, best.z))
    points.push(best)
    travelled += step
  }
  return points
}
