/**
 * ESA WorldCover classes that can carry trees. Closed forest stays closed;
 * shrub and grass carry only scattered individuals, so an open coastal plain
 * gains trees without being painted as woodland.
 */
const COVER_TREE_DENSITY: Record<number, number> = {
  10: 1,    // tree cover
  95: 1,    // mangroves
  20: 0.22, // shrubland
  30: 0.12, // grassland / pasture
  40: 0.05, // cropland (hedgerows, windbreaks)
}

/** Placement probability for one candidate tree site on a mapped cover class. */
export function forestCoverChance(cover: number | null, climateVeg: number) {
  if (cover === null) return 0
  const base = COVER_TREE_DENSITY[cover] ?? 0
  if (base <= 0 || base >= 1) return base
  // Arid sites keep their open character; humid coasts and savannas keep the
  // full class density. Closed forest is never thinned by this factor.
  const climate = Math.min(1, Math.max(0.35, 0.30 + climateVeg * 0.95))
  return base * climate
}

/**
 * Trees stop below the permanent snow line. Mapped WorldCover forest can run
 * a little above the visible tree line because a 30 m class cell straddles it.
 */
export function treeLineLimit(snowLine: number) {
  return snowLine - 450
}
