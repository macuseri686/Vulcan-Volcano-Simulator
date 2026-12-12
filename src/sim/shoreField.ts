/**
 * Shore field: signed depth (metres), offshore normal X/Z, signed distance
 * from the waterline (metres). Float storage preserves sub-metre shallows.
 */
export function shoreDistances(depth: Float32Array, size: number, spacing: number) {
  const distance = new Float32Array(depth.length).fill(size * spacing * 2)
  const at = (x: number, y: number) => y * size + x
  const neighbours = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = at(x, y), d = depth[i]
    if (d === 0) distance[i] = 0
    for (const [dx, dy] of neighbours) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue
      const other = depth[at(nx, ny)]
      if ((d > 0) !== (other > 0)) distance[i] = Math.min(distance[i], spacing * Math.abs(d) / Math.max(1e-6, Math.abs(d) + Math.abs(other)))
    }
  }
  const diagonal = spacing * Math.SQRT2
  // Eight-connected chamfer sweep, initialized with sub-cell coast crossings.
  for (let pass = 0; pass < 2; pass++) {
    const direction = pass ? -1 : 1
    for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
      const x = pass ? size - 1 - xx : xx, y = pass ? size - 1 - yy : yy
      const i = at(x, y), px = x - direction, py = y - direction
      if (px >= 0 && px < size) distance[i] = Math.min(distance[i], distance[at(px, y)] + spacing)
      if (py >= 0 && py < size) {
        distance[i] = Math.min(distance[i], distance[at(x, py)] + spacing)
        for (let dx = -1; dx <= 1; dx += 2) if (x + dx >= 0 && x + dx < size)
          distance[i] = Math.min(distance[i], distance[at(x + dx, py)] + diagonal)
      }
    }
  }
  for (let i = 0; i < distance.length; i++) if (depth[i] < 0) distance[i] *= -1
  return distance
}

export function makeShoreField(depth: Float32Array, size: number, spacing: number) {
  const distance = shoreDistances(depth, size, spacing)
  const at = (x: number, y: number) => y * size + x
  const field = new Float32Array(depth.length * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = at(x, y)
    const dx = distance[at(Math.min(size - 1, x + 1), y)] - distance[at(Math.max(0, x - 1), y)]
    const dz = distance[at(x, Math.min(size - 1, y + 1))] - distance[at(x, Math.max(0, y - 1))]
    const length = Math.max(1e-6, Math.hypot(dx, dz))
    field[i * 4] = depth[i]
    field[i * 4 + 1] = dx / length
    field[i * 4 + 2] = dz / length
    field[i * 4 + 3] = distance[i]
  }
  return field
}
