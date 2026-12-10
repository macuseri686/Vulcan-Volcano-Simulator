export interface RimOutlet {
  x: number
  z: number
  angle: number
  elevation: number
}

/**
 * Find low spillways in a crater rim. Each radial profile is scored by its
 * highest point: lava must cross that lip before it can run down the outside.
 */
export function findRimOutlets(
  height: (x: number, z: number) => number,
  craterRadius: number,
  count = 3,
  preferredAngle?: number,
  minSeparation = 0.7,
): RimOutlet[] {
  const candidates: RimOutlet[] = []
  for (let i = 0; i < 72; i++) {
    const angle = i * Math.PI * 2 / 72
    let lip: RimOutlet = { x: 0, z: 0, angle, elevation: -Infinity }
    for (let j = 0; j <= 12; j++) {
      const r = Math.max(40, craterRadius) * (0.45 + j / 12)
      const x = Math.cos(angle) * r
      const z = Math.sin(angle) * r
      const elevation = height(x, z)
      if (elevation > lip.elevation) lip = { x, z, angle, elevation }
    }
    candidates.push(lip)
  }
  candidates.sort((a, b) => a.elevation - b.elevation)
  const selected: RimOutlet[] = []
  if (preferredAngle !== undefined) {
    // Select the lowest available lip on the near side; this stays a real
    // local low point, while making at least one spill visible to the camera.
    const near = candidates.find((candidate) =>
      Math.cos(candidate.angle - preferredAngle) > 0.45)
    if (near) selected.push(near)
  }
  for (const candidate of candidates) {
    if (selected.length >= count) break
    if (selected.every((other) => Math.abs(Math.atan2(
      Math.sin(candidate.angle - other.angle),
      Math.cos(candidate.angle - other.angle),
    )) > minSeparation)) {
      selected.push(candidate)
      if (selected.length >= count) break
    }
  }
  return selected
}
