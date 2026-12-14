import { clamp } from '../lib/noise'

type Bed = (x:number,z:number)=>number
type Point = {x:number;y:number;z:number}

/** Integrate retained snow swept up by the advancing front. Ignore the
 * already hot vent and let isolated patches drain away between snowfields. */
export function lavaSnowContact(points:Point[],width:number,crater:number,snow:Bed) {
  let reserve=0
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i]
    if(Math.hypot(b.x,b.z)<crater*1.9) continue
    const dx=b.x-a.x,dz=b.z-a.z,step=Math.hypot(dx,dz)
    if(step<.001) continue
    const scale=width*.27/step
    const pack=.5*snow(b.x,b.z)+.25*(snow(b.x-dz*scale,b.z+dx*scale)+snow(b.x+dz*scale,b.z-dx*scale))
    reserve=reserve*Math.exp(-step/145)+Math.max(0,pack-.1)*width*step
    if(pack>.18 && reserve>=2300 && b.y<a.y) return i
  }
  return -1
}

/** Look for retained snow in a drainage hollow outside the hot crater rim.
 * The bare summit and dry, wind-scoured shoulders are not meltwater sources. */
export function meltCatchment(angle:number, crater:number, radius:number, height:Bed, snow:Bed) {
  const inner=Math.max(260,crater*2.06,radius*.16)
  const span=Math.min(1250,Math.max(260,radius*.19))
  let best:Point|undefined, score=-Infinity
  for(let i=0;i<=10;i++) for(let j=-4;j<=4;j++) {
    const a=angle+j*.049,r=inner+span*i/10
    const dx=Math.cos(a),dz=Math.sin(a),x=r*dx,z=r*dz
    const pack=snow(x,z)
    if(pack<.045) continue
    const y=height(x,z)
    const hollow=(height(x-dz*75,z+dx*75)+height(x+dz*75,z-dx*75))*.5-y
    const drop=y-height(x+dx*65,z+dz*65)
    const rank=pack*1.65+clamp(hollow/60,-.45,.45)+clamp(drop/120,-.4,.3)-i*.052
    if(rank>score) {best={x,y,z};score=rank}
  }
  return best
}

/** Trace two small feeders backwards from the confluence. Each step must
 * be uphill, so reversing the route never sends water over a divide. */
export function meltTributary(outlet:Point, side:number, crater:number, height:Bed, snow:Bed) {
  const path=[outlet]
  const radial=Math.atan2(-outlet.z,-outlet.x)
  const phase=outlet.x*.021+outlet.z*.016+side*2
  const step=clamp(Math.hypot(outlet.x,outlet.z)*.017,9,32)
  for(let i=0;i<12+4*Math.sin(phase);i++) {
    const p=path[path.length-1]
    const slope=Math.atan2(height(p.x,p.z+step)-height(p.x,p.z-step),
      height(p.x+step,p.z)-height(p.x-step,p.z))
    const bend=Math.sin(phase+i*.71)*.29
    const upstream=radial+side*(.68-i*.039)+bend+Math.sin(slope-radial)*.44
    let next:Point|undefined,score=-Infinity
    for(let j=-3;j<=3;j++) {
      const a=upstream+j*.14
      const x=p.x+step*Math.cos(a),z=p.z+step*Math.sin(a)
      if(Math.hypot(x,z)<crater*1.77) continue
      const y=height(x,z),pack=snow(x,z)
      if(y<=p.y || pack<.025) continue
      const rank=pack+Math.min(.75,(y-p.y)/step)*.55-Math.abs(j)*.042
      if(rank>score) {score=rank;next={x,y,z}}
    }
    if(!next) break
    path.push(next)
  }
  return path.reverse()
}

/** Compressed eruption clock. Use distance along the bed, not vertex count:
 * a surge slows through ponded sections and spreads onto flatter fans. */
export function laharProfile(points: readonly {x:number; y:number; z:number}[]) {
  const arrival = new Float32Array(points.length)
  const spread = new Float32Array(points.length)
  let elapsed = 0
  for (let i=0; i<points.length; i++) {
    const a=points[Math.max(0,i-2)], b=points[Math.min(points.length-1,i+2)]
    const grade=clamp((a.y-b.y)/Math.max(1,Math.hypot(b.x-a.x,b.z-a.z)),0,.6)
    const speed=Math.sqrt(.025+grade)
    spread[i]=clamp(.46/Math.sqrt(speed),.5,1.15)
    if (i) {
      const p=points[i-1], q=points[i]
      elapsed+=Math.hypot(q.x-p.x,q.z-p.z,q.y-p.y)/speed
    }
    arrival[i]=elapsed
  }
  const duration=clamp(elapsed/3700,5,18)
  for(let i=0;i<arrival.length;i++) arrival[i]*=duration/Math.max(elapsed,.001)
  return {arrival,spread}
}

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
