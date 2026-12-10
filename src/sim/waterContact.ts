import { landCoverAt } from './landcover'

/** True where a route encounters mapped inland water or the sea surface. */
export function isWaterContact(
  env: { id: string; water: boolean; seaLevel: number },
  x: number,
  z: number,
  groundHeight: number,
) {
  return landCoverAt(env.id, x, z) === 80 || (env.water && groundHeight <= env.seaLevel + 1.5)
}
