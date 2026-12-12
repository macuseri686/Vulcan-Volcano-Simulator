/** Dry materials only: rock, ash, vegetation, sand. Snow is deliberately left
 * to its existing per-fragment accumulation/contact treatment. */
export function softenDryWeights(weights: number[], detail: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0)
  const softened = weights.map((value, i) => {
    const w = Math.max(0, value / Math.max(1e-5, sum))
    const broad = w / (.3 + .7 * w)
    return broad * Math.max(.65, 1 + detail[i] * .3 * (1 - broad))
  })
  const total = softened.reduce((a, b) => a + b, 0)
  return softened.map(w => w * sum / Math.max(1e-5, total))
}

export function lavaStoneWeights(weights: number[], coverage: number) {
  const stone = [1 - weights[2], 0, weights[2], 0]
  return weights.map((w, i) => w * (1 - coverage) + stone[i] * coverage)
}

export const DRY_TERRAIN_BLEND_GLSL = `
vec4 lavaStoneSubstrate(vec4 weights,float coverage) {
  return mix(weights,vec4(1.0-weights.z,0.0,weights.z,0.0),coverage);
}
vec4 softenDryMaterials(vec4 weights, vec2 world) {
  float sum = dot(weights,vec4(1.0));
  vec4 w = max(weights,vec4(0.0))/max(1e-5,sum);
  // Broad continuous overlap, not a threshold on coarse vertex weights.
  w = w/(vec4(.3)+.7*w);
  vec4 detail = vec4(
    landNoise(world*.021+13.7),landNoise(world*.018-27.1),
    landNoise(world*.025+46.3),landNoise(world*.016-8.4))-.5;
  w *= max(vec4(.65),vec4(1.0)+detail*.3*(vec4(1.0)-w));
  return w*sum/max(1e-5,dot(w,vec4(1.0)));
}
`
