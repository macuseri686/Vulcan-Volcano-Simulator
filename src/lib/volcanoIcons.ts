import { typeDefaults, type VolcanoType } from '../sim/data'
import { silhouette } from '../sim/terrainMath'

/** Legible UI glyphs, without exaggerating or changing the simulated terrain. */
export function volcanoIconPath(type: VolcanoType) {
  // A positive-height-only silhouette loses collapsed floors and fissures.
  if (type.id === 'caldera')
    return 'M.04 .82L.17 .43L.27 .15L.34 .57L.44 .72L.56 .72L.66 .57L.73 .15L.83 .43L.96 .82V.94H.04Z'
  if (type.id === 'fissure')
    return 'M.04 .85L.16 .76L.22 .80L.25 .44L.29 .15L.32 .42L.35 .80L.49 .74L.55 .82L.61 .36L.64 .12L.68 .39L.70 .80L.84 .74L.96 .85V.94H.04Z'
  const points = silhouette(type, typeDefaults(type.id))
  const min = Math.min(...points.map(p => p.y)), max = Math.max(...points.map(p => p.y))
  return points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(3)},${(0.12 + (p.y - min) / Math.max(0.001, max - min) * 0.78).toFixed(3)}`).join(' ') + ' Z'
}
