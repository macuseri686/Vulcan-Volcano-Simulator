import { WORLD_RADIUS } from '../sim/terrainMath'
import { INNER_RADIUS, INNER_RINGS, ORBIT_RADIUS, ORBIT_RINGS, TERRAIN_RINGS, TERRAIN_SEGMENTS } from './terrainLayout'

// These thresholds follow the *local rendered surface*, never distance from
// the vent. Forested slopes survive formation; bare rock and snow do not.
export const MIN_TREE_VEGETATION = 0.08
export const MAX_TREE_SNOW = 0.25
export function forestCanGrow(vegetation: number, snow: number) {
  return vegetation >= MIN_TREE_VEGETATION && snow < MAX_TREE_SNOW
}

/** Shader counterpart of Terrain.renderedHeight: same radial faces, including
 * the angular seam and polygonal ring boundaries. Nearest texels carry actual
 * mesh heights and live cover weights, not a second analytic height field. */
export const FOREST_GROUND_GLSL = `
uniform sampler2D tForestGround;
const float fgSegments = ${TERRAIN_SEGMENTS}.0;
const float fgRings = ${TERRAIN_RINGS}.0;
float fgRadius(float ring) {
  if (ring <= ${INNER_RINGS}.0)
    return ${INNER_RADIUS}.0 * pow(ring / ${INNER_RINGS}.0, 1.4);
  if (ring <= ${ORBIT_RINGS}.0)
    return ${INNER_RADIUS}.0 + ${ORBIT_RADIUS - INNER_RADIUS}.0 *
      pow((ring - ${INNER_RINGS}.0) / ${ORBIT_RINGS - INNER_RINGS}.0, 1.08);
  return ${ORBIT_RADIUS}.0 + ${WORLD_RADIUS - ORBIT_RADIUS}.0 *
    pow((ring - ${ORBIT_RINGS}.0) / ${TERRAIN_RINGS - ORBIT_RINGS}.0, 1.6);
}
float fgRing(float radius) {
  if (radius <= ${INNER_RADIUS}.0)
    return ${INNER_RINGS}.0 * pow(max(0.0, radius) / ${INNER_RADIUS}.0, 1.0 / 1.4);
  if (radius <= ${ORBIT_RADIUS}.0)
    return ${INNER_RINGS}.0 + ${ORBIT_RINGS - INNER_RINGS}.0 *
      pow((radius - ${INNER_RADIUS}.0) / ${ORBIT_RADIUS - INNER_RADIUS}.0, 1.0 / 1.08);
  return ${ORBIT_RINGS}.0 + ${TERRAIN_RINGS - ORBIT_RINGS}.0 *
    pow((radius - ${ORBIT_RADIUS}.0) / ${WORLD_RADIUS - ORBIT_RADIUS}.0, 1.0 / 1.6);
}
vec4 fgTexel(float ring, float sector) {
  return texture2D(tForestGround, vec2((mod(sector, fgSegments) + 0.5) / fgSegments,
    (ring + 0.5) / (fgRings + 1.0)));
}
vec3 fgBarycentric(vec2 p, vec2 a, vec2 b, vec2 c) {
  float d = (b.y-c.y)*(a.x-c.x) + (c.x-b.x)*(a.y-c.y);
  if (abs(d) < 0.000001) return vec3(-1.0);
  float wa = ((b.y-c.y)*(p.x-c.x) + (c.x-b.x)*(p.y-c.y)) / d;
  float wb = ((c.y-a.y)*(p.x-c.x) + (a.x-c.x)*(p.y-c.y)) / d;
  return vec3(wa, wb, 1.0-wa-wb);
}
vec4 forestGroundAt(vec2 p) {
  float radius = length(p);
  if (radius < 0.001) return fgTexel(0.0, 0.0);
  float angle = mod(atan(p.y,p.x) + 6.28318530718, 6.28318530718);
  float angleStep = 6.28318530718 / fgSegments;
  float sector = floor(angle / angleStep);
  // Correct for polygonal (not circular) ring edges before inverting the
  // radius. This selects the exact band without a multi-band shader search.
  float polygonRadius = radius * cos(angle-(sector+0.5)*angleStep) / cos(angleStep*0.5);
  float band = clamp(ceil(fgRing(polygonRadius)), 1.0, fgRings);
  vec2 ua = vec2(cos(sector*angleStep),sin(sector*angleStep));
  vec2 ub = vec2(cos((sector+1.0)*angleStep),sin((sector+1.0)*angleStep));
  float ri = fgRadius(band-1.0), ro = fgRadius(band);
  vec2 a = ua*ri, b = ub*ri, c = ua*ro, d = ub*ro;
  vec3 w = fgBarycentric(p, a, d, c);
  if (min(w.x,min(w.y,w.z)) >= -0.00001)
    return fgTexel(band-1.0,sector)*w.x + fgTexel(band,sector+1.0)*w.y + fgTexel(band,sector)*w.z;
  w = fgBarycentric(p, a, b, d);
  return fgTexel(band-1.0,sector)*w.x + fgTexel(band-1.0,sector+1.0)*w.y + fgTexel(band,sector+1.0)*w.z;
}
`
