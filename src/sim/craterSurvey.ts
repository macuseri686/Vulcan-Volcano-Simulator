import { clamp, smoothstep } from '../lib/noise'
import type { VolcanoType } from './data'

/**
 * A small public 3DEP sample of Mount St. Helens' 1980 crater. The survey
 * supplies the real horseshoe rim, breached north wall, headwall benches and
 * rockfall apron. The simulator only scales and joins it to the edifice.
 */
export interface CraterSurvey {
  width: number
  height: number
  spanX: number
  spanZ: number
  scale: number
  data: Uint16Array
  centrePx: [number, number]
  floor: number
  rim: number
  rimRadius: number
  rimRadiusByAngle: number[]
}

let survey: CraterSurvey | null = null

export function currentCraterSurvey() { return survey }

export function registerCraterSurvey(value: CraterSurvey | null) {
  survey = value
}

export function craterSurveyLoaded() {
  return survey !== null
}

export async function loadCraterSurvey() {
  try {
    const base = `${import.meta.env.BASE_URL}assets/dem/sthelens`
    const [metadata, binary] = await Promise.all([fetch(`${base}.json`), fetch(`${base}.bin`)])
    if (!metadata.ok || !binary.ok) return
    const meta = await metadata.json() as Omit<CraterSurvey, 'data'>
    const data = new Uint16Array(await binary.arrayBuffer())
    if (data.length !== meta.width * meta.height) throw new Error('Invalid crater survey dimensions')
    registerCraterSurvey({ ...meta, data })
  } catch (error) {
    console.warn('[crater] USGS survey unavailable; using the analytic crater', error)
  }
}

export function sampleCraterSurvey(x: number, z: number): number | null {
  if (!survey) return null
  const { width, height, spanX, spanZ, data, scale, centrePx } = survey
  const fx = clamp(centrePx[0] + x / (spanX / width), 0, width - 1)
  const fz = clamp(centrePx[1] + z / (spanZ / height), 0, height - 1)
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j
  const at = (ix: number, iz: number) =>
    data[Math.min(iz, height - 1) * width + Math.min(ix, width - 1)] * scale
  return (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - tz) +
    (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * tz
}

/**
 * Replace the analytic bowl with the measured crater. `cone` is the analytic
 * pre-crater cone at this point and `rimCone` the same cone evaluated at the
 * nominal rim radius, so azimuthal mass variation continues outside the rim.
 * Returns null outside the crater, where the normal edifice takes over.
 */
export function surveyedCraterHeight(
  type: VolcanoType,
  x: number,
  z: number,
  cone: number,
  rimCone: number,
): number | null {
  if (!survey || type.id !== 'strato') return null
  const radius = type.profile.crater
  const r = Math.hypot(x, z)
  const q = r / radius
  if (q >= 1.9) return null

  // Use the SAME scale vertically and horizontally. Normalizing survey heights
  // to the cone's floor/rim interval exaggerated the scarps several-fold.
  const metresPerSample = radius / survey.rimRadius
  const sx = x / metresPerSample
  const sz = z / metresPerSample
  const measured = sampleCraterSurvey(sx, sz)
  if (measured === null) return null

  // Keep the measured floor, dome, apron and breach: cutting a circular lake
  // bed into the DEM produced a pedestal and a perfectly round terrace.
  const adapted = rimCone + (measured - survey.rim) * metresPerSample
  // Only the apron joins the synthetic edifice; the headwall stays surveyed.
  const join = smoothstep(1.05, 1.85, q)
  return adapted * (1 - join) + cone * join
}
