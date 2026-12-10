import * as THREE from 'three'

export const ROCK_LAYER_BLEND = 46 / 112

/** Neutral fallback: never pair a photograph with an unrelated noise normal. */
export function flatRockNormal() {
  const texture = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat)
  texture.colorSpace = THREE.NoColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.needsUpdate = true
  return texture
}

export function rockNormalForPair(albedo: THREE.Texture | null, normal: THREE.Texture | null) {
  if (albedo && normal) return normal
  normal?.dispose()
  return flatRockNormal()
}

/** Derive the tangent frame from the actual UVs, including warp and rotation. */
export const ROCK_FRAME_GLSL = /* glsl */ `
  vec3 projectedRockNormal(vec3 sampleNormal, vec2 uv, vec3 geometric, vec3 worldPos, vec2 strength) {
    vec3 dx = dFdx(worldPos), dy = dFdy(worldPos);
    vec2 du = dFdx(uv), dv = dFdy(uv);
    vec3 acrossX = cross(dy, geometric);
    vec3 acrossY = cross(geometric, dx);
    vec3 tangent = acrossX * du.x + acrossY * dv.x;
    vec3 bitangent = acrossX * du.y + acrossY * dv.y;
    float inverseLength = inversesqrt(max(max(dot(tangent, tangent), dot(bitangent, bitangent)), 1e-12));
    vec3 n = sampleNormal * 2.0 - 1.0;
    n.xy *= strength;
    return normalize(tangent * inverseLength * n.x + bitangent * inverseLength * n.y + geometric * n.z);
  }
`

/** Every albedo layer has a normal layer using precisely these same UVs. */
export const ROCK_ALBEDO_GLSL = /* glsl */ `
  float triScale = 64.0;
  vec2 triUvX = vTerrainPos.zy / triScale + warp * 2.1;
  vec2 triUvY = vTerrainPos.xz / triScale + warp * 2.1;
  vec2 triUvZ = vTerrainPos.xy / triScale + warp * 2.1;
  mat2 rockTurn = mat2(0.8, -0.6, 0.6, 0.8);
  vec2 triUvX2 = rockTurn * triUvX * 2.7 + 0.17;
  vec2 triUvY2 = rockTurn * triUvY * 2.7 + 0.17;
  vec2 triUvZ2 = rockTurn * triUvZ * 2.7 + 0.17;
  vec3 cRock = texture2D(tRock, triUvX).rgb * tn.x +
    texture2D(tRock, triUvY).rgb * tn.y + texture2D(tRock, triUvZ).rgb * tn.z;
  vec3 cRockB = texture2D(tRock, triUvX2).rgb * tn.x +
    texture2D(tRock, triUvY2).rgb * tn.y + texture2D(tRock, triUvZ2).rgb * tn.z;
`

export const ROCK_NORMAL_GLSL = /* glsl */ `
  vec3 rockA =
    projectedRockNormal(texture2D(normalMap, triUvX).xyz, triUvX, geometric, vTerrainPos, normalScale) * tn.x +
    projectedRockNormal(texture2D(normalMap, triUvY).xyz, triUvY, geometric, vTerrainPos, normalScale) * tn.y +
    projectedRockNormal(texture2D(normalMap, triUvZ).xyz, triUvZ, geometric, vTerrainPos, normalScale) * tn.z;
  vec3 rockB =
    projectedRockNormal(texture2D(normalMap, triUvX2).xyz, triUvX2, geometric, vTerrainPos, normalScale) * tn.x +
    projectedRockNormal(texture2D(normalMap, triUvY2).xyz, triUvY2, geometric, vTerrainPos, normalScale) * tn.y +
    projectedRockNormal(texture2D(normalMap, triUvZ2).xyz, triUvZ2, geometric, vTerrainPos, normalScale) * tn.z;
  vec3 rockN = normalize(mix(rockA, rockB, ${ROCK_LAYER_BLEND.toFixed(9)}));
`
