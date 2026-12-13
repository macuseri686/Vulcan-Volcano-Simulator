import type { VolcanoKind } from '../sim/data'
import type { FormationProcess } from '../sim/formation'
import { smoothstep } from '../lib/noise'

/** Dense central jet with a minority of wider bombs, not a cone-wide firework. */
export function formationJetShape(
  process: 'lava' | 'tephra', kind: VolcanoKind,
  radius: number, crater: number, height: number, random: () => number,
) {
  const core = random() < .82
  const distance = process === 'lava'
    ? crater * (core ? .015 + random() * .09 : .12 + random() * .13)
    : radius * (core ? .012 + random() * .065 : .10 + random() * .14)
  const peak = process === 'lava' ? (kind === 'fissure' ? 76 : 95) * (.75 + random() * .65)
    : Math.max(110, Math.min(520, height * .16)) * (.75 + random() * .5)
  const size = 2.5 + random() ** 2 * 7
  return { distance, peak, size }
}

export function formationClastRate(process: FormationProcess, kind: VolcanoKind) {
  if (process === 'lava') return 220
  if (process === 'tephra') return kind === 'caldera' ? 36 : kind === 'cinder' ? 280 : 200
  return process === 'steam-blast' ? 110 : 35
}

export function formationClastHeat(process: FormationProcess, age: number, flight: number) {
  if (process === 'steam-blast' || process === 'extrusion') return 0
  if (process === 'pillow') return 1 - smoothstep(.1, 1, age)
  return 1 - smoothstep(flight * .55, flight + 1, age)
}
