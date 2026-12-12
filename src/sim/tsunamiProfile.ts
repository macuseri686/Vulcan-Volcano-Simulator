/** Visual wave train, broad enough to resolve on the survey-distance mesh. */
export const TSUNAMI_PROFILE = { width: 420, spread: .025, amplitude: 90, crestWidth: .24 } as const

export function tsunamiAmplitude(depth: number, strength: number) {
  if (depth < .05 || strength < .001) return 0
  return Math.min(strength * TSUNAMI_PROFILE.amplitude *
    Math.min(3, Math.max(1, (500 / Math.max(depth, 3)) ** .25)), depth * .65)
}
