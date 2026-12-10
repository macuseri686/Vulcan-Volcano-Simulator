export interface ShorePoint {
  x: number
  z: number
  value: number
}

/** Clip a triangle to the wet side of an interpolated land-cover threshold. */
export function clipWetTriangle(triangle: ShorePoint[], threshold = 0.5) {
  const polygon: ShorePoint[] = []
  const crossings: ShorePoint[] = []
  for (let k = 0; k < triangle.length; k++) {
    const a = triangle[k], b = triangle[(k + 1) % triangle.length]
    const insideA = a.value >= threshold, insideB = b.value >= threshold
    if (insideA) polygon.push(a)
    if (insideA !== insideB) {
      const t = (threshold - a.value) / (b.value - a.value)
      const point = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, value: threshold }
      polygon.push(point)
      crossings.push(point)
    }
  }
  return { polygon, crossings }
}
