import { smoothstep } from '../lib/noise'
import { FORMATION_EVENTS, type FormationEvent } from '../sim/formation'
import type { VolcanoKind } from '../sim/data'
import { FORMATION_SECONDS } from '../sim/timing'

export const LAVA_LAYER_SECONDS = { spread: 3, cool: 2.5, black: 2, fade: 3 }

export type LavaEpisode = FormationEvent & { pooling: boolean }
export type LayerClock = { startedAt?: number }

export function lavaFumeRate(heat: number, opacity: number, pool: boolean) {
  return (pool ? 4 : 1.5) * smoothstep(.08, .55, heat) * opacity
}

/** Smoothly sample a footprint field instead of snapping to grid cells. */
export function sampleFootprint(values: ArrayLike<number>, n: number, u: number, v: number) {
  const x = Math.max(0, Math.min(n - 1, u * (n - 1)))
  const z = Math.max(0, Math.min(n - 1, v * (n - 1)))
  const ix = Math.min(n - 2, Math.floor(x)), iz = Math.min(n - 2, Math.floor(z))
  const tx = x - ix, tz = z - iz
  return values[iz * n + ix] * (1 - tx) * (1 - tz) +
    values[iz * n + ix + 1] * tx * (1 - tz) +
    values[(iz + 1) * n + ix] * (1 - tx) * tz +
    values[(iz + 1) * n + ix + 1] * tx * tz
}

/** Alpha-sorted geometry must not put an old black crust above fresh lava when
 * the camera or a growing mesh's bounding centre moves. Keep within the lava
 * band (2..3), ahead of the plume and the chamber hologram. */
export function formationLayerOrder(start: number, feeder = false) {
  return 2 + start * .5 + (feeder ? .00001 : 0)
}

/** Start the cooling clock when this layer can actually be displayed, not while
 * its geometry is still preparing. Feed and pool share one clock. */
export function displayedFlowLifecycle(start: number, end: number, progress: number,
  time: number, clock: LayerClock) {
  if (progress < start) return { ...flowLifecycle(start, end, start), progress: start }
  clock.startedAt ??= time
  const shownProgress = start + Math.max(0, time - clock.startedAt) / FORMATION_SECONDS
  return { ...flowLifecycle(start, end, shownProgress), progress: shownProgress }
}

/** A short, strictly descending feeder into the first local collecting area. */
export function poolFeeder(height: (x: number, z: number) => number,
  origin: { x: number; z: number }, radius: number) {
  const points = [{ x: origin.x, z: origin.z }]
  const step = Math.max(3, radius / 24)
  for (let i = 0; i < 14; i++) {
    const p = points[points.length - 1]
    let best = p, lowest = height(p.x, p.z) - .05
    for (let j = 0; j < 24; j++) {
      const angle = j / 24 * Math.PI * 2
      const q = { x: p.x + Math.cos(angle) * step, z: p.z + Math.sin(angle) * step }
      const h = height(q.x, q.z)
      if (h < lowest) { lowest = h; best = q }
    }
    if (best === p) break
    points.push(best)
  }
  return points
}

export function formationSheetSize(progress: number, radius: number) {
  const grown = smoothstep(.1, .85, progress)
  return { reach: radius * (.22 + .36 * grown), width: radius * (.065 + .075 * grown) }
}

/** Broad, shallow emplacement over the flank, not a horizontal lake constrained
 * to the first summit depression. The routed trunk supplies connected lobes;
 * lateral distance and high ground delay/limit their spread. */
export function sheetFootprint(height: (x: number, z: number) => number,
  route: { x: number; z: number }[], width: number, n = 49) {
  const xs = route.map(p => p.x), zs = route.map(p => p.z)
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs)
  const origin = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }
  const radius = Math.max(maxX - minX, maxZ - minZ) / 2 + width * 1.4
  const step = radius * 2 / (n - 1)
  const point = (id: number) => ({ x: origin.x - radius + id % n * step,
    z: origin.z - radius + Math.floor(id / n) * step })
  const cells = new Uint8Array(n * n), arrival = new Float32Array(n * n).fill(1)
  const lengths = [0]
  for (let i = 1; i < route.length; i++) lengths.push(lengths[i - 1] +
    Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z))
  const total = lengths[lengths.length - 1] || 1
  for (let id = 0; id < cells.length; id++) {
    const p = point(id)
    let nearest = Infinity, along = 0, nearestX = p.x, nearestZ = p.z
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i], dx = b.x - a.x, dz = b.z - a.z
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / Math.max(1e-6, dx * dx + dz * dz)))
      const x = a.x + t * dx, z = a.z + t * dz, d = Math.hypot(p.x - x, p.z - z)
      if (d < nearest) {
        nearest = d; along = (lengths[i - 1] + t * (lengths[i] - lengths[i - 1])) / total
        nearestX = x; nearestZ = z
      }
    }
    const rise = Math.max(0, height(p.x, p.z) - height(nearestX, nearestZ))
    // Low benches spread wider; a neighbouring high ridge is not painted over.
    const localWidth = width * (.75 + .25 * Math.sin(along * Math.PI))
    const lateral = nearest / localWidth
    if (lateral > 1 || nearest > step * .8 && rise > Math.max(12, width * .35)) continue
    cells[id] = 1
    arrival[id] = Math.min(.94, along * .65 + lateral * .27 + rise / Math.max(1, width) * .1)
  }
  // Keep only cells connected to the vent/trunk, excluding detached pockets
  // on the far side of a ridge.
  const source = route[0]
  const sx = Math.max(0, Math.min(n - 1, Math.round((source.x - origin.x + radius) / step)))
  const sz = Math.max(0, Math.min(n - 1, Math.round((source.z - origin.z + radius) / step)))
  const seed = sz * n + sx, connected = new Uint8Array(n * n), queue = [seed]
  cells[seed] = 1; arrival[seed] = 0; connected[seed] = 1
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i], x = id % n, z = Math.floor(id / n)
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, nz = z + dz, next = nz * n + nx
      if ((!dx && !dz) || nx < 0 || nz < 0 || nx >= n || nz >= n || !cells[next] || connected[next]) continue
      connected[next] = 1; queue.push(next)
    }
  }
  return { origin, radius, footprint: { cells: connected, arrival, point, n } }
}

/** A pool cannot stand higher than its lowest escape saddle. If there is no
 * retaining basin at the vent, the batch is a thin ground-following sheet. */
export function poolSurfaceState(height: (x: number, z: number) => number,
  origin: { x: number; z: number }, outlet: { x: number; z: number }[],
  depth: number, reveal: number) {
  const source = height(origin.x, origin.z)
  let spill = source
  for (const p of outlet) spill = Math.max(spill, height(p.x, p.z))
  const retained = Math.max(0, spill - source - 1)
  return {
    level: source + Math.min(depth * smoothstep(0, 1, reveal), retained),
    ponded: smoothstep(1, 5, retained),
  }
}

/** Visual emplacement pulses, independent of the surveyed edifice clock. */
export function lavaEpisodes(kind: VolcanoKind): LavaEpisode[] {
  // Separate the exposed overflows from the pillow deposition clocks:
  // they transport the same melt and must not add a second edifice.
  if(kind==='submarine') return Array.from({length:5},(_,i)=>({
    process:'lava',start:.685+i*.051,end:.785+i*.051,angle:.7+i*2.4,vent:0,pooling:false,
  }))
  const sources = FORMATION_EVENTS[kind].filter(e => e.process === 'lava')
  if (!sources.length) return []
  // Space visible batches independently of the short geological source clocks.
  // Do not double every source: that crowded successive layers into flashes.
  // Caldera batches finish before roof collapse; other types use the full build.
  const count = kind === 'caldera' ? 5 : kind==='fissure' ? 8 : 9
  const lastStart = kind === 'caldera' ? .43 : .84
  const core = (LAVA_LAYER_SECONDS.spread + LAVA_LAYER_SECONDS.cool + LAVA_LAYER_SECONDS.black) / FORMATION_SECONDS
  return Array.from({ length: count }, (_, i) => {
    const firstStart = kind==='fissure' ? sources[0].start+.03 : .045
    const start = firstStart + i / (count - 1) * (lastStart - firstStart)
    const active = kind==='fissure' ? sources.filter(e=>e.start+.03<=start && e.end>start+.04) : sources
    const source = kind==='fissure' ? active[i%active.length] : sources[Math.floor(i / (count - 1) * (sources.length - 1))]
    return { ...source, start, end: start + core,
      pooling: start < .5 || i % 3 !== 2 }
  })
}

/** Connected cells below a shallow batch's maximum liquid head. */
export function poolFootprint(height: (x: number, z: number) => number,
  origin: { x: number; z: number }, radius: number, depth: number, n = 33) {
  const mid = (n - 1) / 2, step = radius / mid
  const level = height(origin.x, origin.z) + depth
  const cells = new Uint8Array(n * n)
  const arrival = new Float32Array(n * n).fill(1)
  const point = (id: number) => ({ x: origin.x + (id % n - mid) * step,
    z: origin.z + (Math.floor(id / n) - mid) * step })
  const queue = [mid * n + mid]
  cells[queue[0]] = 1
  arrival[queue[0]] = 0
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i], x = id % n, z = Math.floor(id / n)
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz, next = nz * n + nx
      if (nx < 0 || nz < 0 || nx >= n || nz >= n || cells[next]) continue
      if (Math.hypot(nx - mid, nz - mid) > mid) continue
      const p = point(next)
      if (height(p.x, p.z) > level) continue
      cells[next] = 1
      arrival[next] = arrival[id] + 1
      queue.push(next)
    }
  }
  let longest = 1
  for (const id of queue) longest = Math.max(longest, arrival[id])
  for (const id of queue) arrival[id] = arrival[id] / longest * .92
  return { cells, point, n, arrival }
}

export function flowLifecycle(start: number, end: number, progress: number) {
  const t = Math.max(0, Math.min(1, (progress - start) / (end - start)))
  const core = LAVA_LAYER_SECONDS.spread + LAVA_LAYER_SECONDS.cool + LAVA_LAYER_SECONDS.black
  const spreadEnd = LAVA_LAYER_SECONDS.spread / core
  const coolEnd = (LAVA_LAYER_SECONDS.spread + LAVA_LAYER_SECONDS.cool) / core
  return {
    reveal: smoothstep(0, spreadEnd, t),
    heat: 1 - smoothstep(spreadEnd, coolEnd, t),
    // Let the cooled skin overlap the next batch rather than flashing off at
    // the episode boundary. Fade-in also covers a late geometry preparation.
    fade: smoothstep(start, start + 1 / FORMATION_SECONDS, progress) *
      (1 - smoothstep(end, Math.min(1, end + LAVA_LAYER_SECONDS.fade / FORMATION_SECONDS), progress)),
  }
}

export function poolSupportedHeight(bed: number, level: number, ponded: number, maxDepth: number) {
  return bed + Math.min(Math.max(level - bed, 0), maxDepth) * ponded + 1
}

/** Minimum hydraulic head route to the edge of a local catchment.
 * Unlike directional steering, an uphill step is possible only behind a
 * connected pool whose surface reaches that saddle. */
export function spillRoute(
  height: (x: number, z: number) => number,
  origin: { x: number; z: number }, radius: number,
) {
  const n = 65, mid = (n - 1) / 2, step = radius / mid
  const count = n * n, bed = new Float64Array(count)
  const cost = new Float64Array(count).fill(Infinity)
  const distance = new Float64Array(count).fill(Infinity)
  const parent = new Int32Array(count).fill(-1)
  const done = new Uint8Array(count)
  const point = (i: number) => ({ x: origin.x + (i % n - mid) * step, z: origin.z + (Math.floor(i / n) - mid) * step })
  for (let i = 0; i < count; i++) {
    const p = point(i)
    bed[i] = height(p.x, p.z)
  }
  const source = mid * n + mid
  cost[source] = bed[source]; distance[source] = 0
  let target = source
  // Bounded 65² search, no repeated noise evaluations in the search itself.
  type Entry = { id: number; cost: number; distance: number }
  const heap: Entry[] = []
  const less = (a: Entry, b: Entry) => a.cost < b.cost || a.cost === b.cost && a.distance < b.distance
  const push = (id: number) => {
    heap.push({ id, cost: cost[id], distance: distance[id] })
    let i = heap.length - 1
    while (i && less(heap[i], heap[(i - 1) >> 1])) {
      const p = (i - 1) >> 1
      ;[heap[i], heap[p]] = [heap[p], heap[i]]; i = p
    }
  }
  push(source)
  while (heap.length) {
    const id = heap[0].id, last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      let i = 0
      for (;;) {
        let j = i * 2 + 1
        if (j >= heap.length) break
        if (j + 1 < heap.length && less(heap[j + 1], heap[j])) j++
        if (!less(heap[j], heap[i])) break
        ;[heap[i], heap[j]] = [heap[j], heap[i]]; i = j
      }
    }
    if (done[id]) continue
    done[id] = 1
    const x = id % n, z = Math.floor(id / n)
    if (Math.hypot(x - mid, z - mid) >= mid - 1) { target = id; break }
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dz) || x + dx < 0 || x + dx >= n || z + dz < 0 || z + dz >= n) continue
      const next = id + dz * n + dx
      if (done[next]) continue
      const p = point(id), q = point(next)
      // Sample between cells too: a narrow rim must not be tunnelled through.
      const saddle = Math.max(bed[next], height((p.x + q.x) / 2, (p.z + q.z) / 2))
      const c = Math.max(cost[id], saddle), d = distance[id] + Math.hypot(dx, dz)
      if (c < cost[next] || c === cost[next] && d < distance[next]) {
        cost[next] = c; distance[next] = d; parent[next] = id; push(next)
      }
    }
  }
  const result = []
  for (let i = target; i !== -1; i = parent[i]) result.push(point(i))
  return result.reverse()
}
