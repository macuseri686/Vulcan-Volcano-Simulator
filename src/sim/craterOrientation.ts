import type { EnvironmentDef, VolcanoType } from './data'

/** Orient the coast crater without rotating the map or the outer edifice. */
export function craterRotation(env: EnvironmentDef, type: VolcanoType) {
  return env.id === 'coast' && type.id === 'strato' ? Math.PI : 0
}
