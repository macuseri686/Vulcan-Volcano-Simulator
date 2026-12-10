/** Use the baked stand representation beyond the detailed-tree range. */
export function useFarForest(distanceSquared: number) {
  return distanceSquared > 6000 * 6000
}
