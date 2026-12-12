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
  // Four independently offset patches, with explicit gradients so changing
  // patch IDs cannot corrupt mip selection along their boundaries.
  vec4 rockSample(sampler2D source, vec2 uv) {
    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    f = f*f*f*(f*(f*6.0-15.0)+10.0);
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    vec2 a = vec2(landNoise(cell+17.3),landNoise(cell+91.7))*37.0;
    vec2 b = vec2(landNoise(cell+vec2(1,0)+17.3),landNoise(cell+vec2(1,0)+91.7))*37.0;
    vec2 c = vec2(landNoise(cell+vec2(0,1)+17.3),landNoise(cell+vec2(0,1)+91.7))*37.0;
    vec2 d = vec2(landNoise(cell+vec2(1,1)+17.3),landNoise(cell+vec2(1,1)+91.7))*37.0;
    return mix(mix(textureGrad(source,uv+a,dx,dy),textureGrad(source,uv+b,dx,dy),f.x),
      mix(textureGrad(source,uv+c,dx,dy),textureGrad(source,uv+d,dx,dy),f.x),f.y);
  }
  vec3 terrainPhoto(sampler2D source, vec3 world, float scale, vec3 weights) {
    return rockSample(source,world.zy/scale).rgb*weights.x+
      rockSample(source,world.xz/scale).rgb*weights.y+
      rockSample(source,world.xy/scale).rgb*weights.z;
  }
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
  vec3 terrainPhotoNormal(sampler2D source, vec3 world, float scale,
      vec3 weights, vec3 geometric, vec2 strength) {
    vec2 x=world.zy/scale,y=world.xz/scale,z=world.xy/scale;
    return normalize(
      projectedRockNormal(rockSample(source,x).xyz,x,geometric,world,strength)*weights.x+
      projectedRockNormal(rockSample(source,y).xyz,y,geometric,world,strength)*weights.y+
      projectedRockNormal(rockSample(source,z).xyz,z,geometric,world,strength)*weights.z);
  }
`

/** Every albedo layer has a normal layer using precisely these same UVs. */
export const ROCK_ALBEDO_GLSL = /* glsl */ `
  float triScale = 280.0;
  // Randomized patches already hide repetition. Do not domain-warp these
  // UVs: a warp derivative can cancel the world-space UV derivative, folding
  // the map and dragging a few texels into long curved streaks.
  vec2 triUvX = vTerrainPos.zy / triScale;
  vec2 triUvY = vTerrainPos.xz / triScale;
  vec2 triUvZ = vTerrainPos.xy / triScale;
  mat2 rockTurn = mat2(0.8, -0.6, 0.6, 0.8);
  vec2 triUvX2 = rockTurn * triUvX * 2.7 + 0.17;
  vec2 triUvY2 = rockTurn * triUvY * 2.7 + 0.17;
  vec2 triUvZ2 = rockTurn * triUvZ * 2.7 + 0.17;
  vec3 cRock = rockSample(tRock, triUvX).rgb * tn.x +
    rockSample(tRock, triUvY).rgb * tn.y + rockSample(tRock, triUvZ).rgb * tn.z;
  vec3 cRockB = rockSample(tRock, triUvX2).rgb * tn.x +
    rockSample(tRock, triUvY2).rgb * tn.y + rockSample(tRock, triUvZ2).rgb * tn.z;
`

export const ROCK_NORMAL_GLSL = /* glsl */ `
  vec3 rockA =
    projectedRockNormal(rockSample(normalMap, triUvX).xyz, triUvX, geometric, vTerrainPos, normalScale) * tn.x +
    projectedRockNormal(rockSample(normalMap, triUvY).xyz, triUvY, geometric, vTerrainPos, normalScale) * tn.y +
    projectedRockNormal(rockSample(normalMap, triUvZ).xyz, triUvZ, geometric, vTerrainPos, normalScale) * tn.z;
  vec3 rockB =
    projectedRockNormal(rockSample(normalMap, triUvX2).xyz, triUvX2, geometric, vTerrainPos, normalScale) * tn.x +
    projectedRockNormal(rockSample(normalMap, triUvY2).xyz, triUvY2, geometric, vTerrainPos, normalScale) * tn.y +
    projectedRockNormal(rockSample(normalMap, triUvZ2).xyz, triUvZ2, geometric, vTerrainPos, normalScale) * tn.z;
  vec3 rockN = normalize(mix(rockA, rockB, ${ROCK_LAYER_BLEND.toFixed(9)}));
`
