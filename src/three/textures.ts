import * as THREE from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { fbm2, hash2i, mulberry32, clamp } from '../lib/noise'
import { rockNormalForPair } from './rockMapping'

export interface TextureSet {
  rock: MapSet
  basalt: MapSet
  ash: MapSet
  snow: MapSet
  sand: MapSet
  grass: MapSet
  forest: MapSet
  detail: MapSet
  lava: MapSet
}

export interface MapSet {
  albedo: THREE.Texture
  normal?: THREE.Texture
  /** Cooled-lava scalar pack: R = roughness, G = ambient occlusion, B = height. */
  packed?: THREE.Texture
}

interface Manifest {
  textures: Record<string, {
    albedo?: string
    normal?: string
    rough?: string
    ao?: string
    height?: string
  }>
  hdri: Record<string, string>
}

type Loader = (url: string) => Promise<THREE.Texture>

/* ------------------------------------------------------------------ */
/* Procedural fallbacks                                                */
/* ------------------------------------------------------------------ */

const SIZE = 256

function canvasTexture(size: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  paint(ctx)
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 4
  return tex
}

function noiseCanvas(size: number, seed: number, base: [number, number, number], contrast = 1) {
  return canvasTexture(size, (ctx) => {
    const img = ctx.createImageData(size, size)
    const rnd = mulberry32(seed)
    const off = rnd() * 100
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n = fbm2((x / size) * 6 + off, (y / size) * 6 + off, 5, 2.03, 0.5, seed)
        const v = clamp(0.35 + (n - 0.5) * contrast, 0, 1)
        const i = (y * size + x) * 4
        img.data[i] = base[0] * v
        img.data[i + 1] = base[1] * v
        img.data[i + 2] = base[2] * v
        img.data[i + 3] = 255
      }
    }
    ctx.putImageData(img, 0, 0)
  })
}

function proceduralNormal(size: number, seed: number, strength = 2) {
  const heights = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      heights[y * size + x] = fbm2((x / size) * 8, (y / size) * 8, 4, 2.1, 0.5, seed)
    }
  }
  return canvasTexture(size, (ctx) => {
    const img = ctx.createImageData(size, size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const hL = heights[y * size + ((x + size - 1) % size)]
        const hR = heights[y * size + ((x + 1) % size)]
        const hD = heights[((y + size - 1) % size) * size + x]
        const hU = heights[((y + 1) % size) * size + x]
        let nx = (hL - hR) * strength
        let ny = (hD - hU) * strength
        let nz = 1
        const len = Math.hypot(nx, ny, nz)
        nx /= len
        ny /= len
        nz /= len
        const i = (y * size + x) * 4
        img.data[i] = (nx * 0.5 + 0.5) * 255
        img.data[i + 1] = (ny * 0.5 + 0.5) * 255
        img.data[i + 2] = (nz * 0.5 + 0.5) * 255
        img.data[i + 3] = 255
      }
    }
    ctx.putImageData(img, 0, 0)
  })
}

/* ------------------------------------------------------------------ */
/* Special-purpose generated maps                                      */
/* ------------------------------------------------------------------ */

/** Soft, billowy smoke sprite with a ragged alpha edge. */
export function makePuffTexture(size = 256) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const seed = 91
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 2 - 1
      const ny = (y / size) * 2 - 1
      const n =
        fbm2(x / size * 5 + 3, y / size * 5 + 8, 5, 2.03, 0.55, seed) * 0.7 +
        fbm2(x / size * 13, y / size * 13, 3, 2.1, 0.5, seed + 3) * 0.3
      const angle = Math.atan2(ny, nx)
      const edge = 0.75 + 0.09 * Math.sin(angle * 5 + 0.5) +
        0.06 * Math.sin(angle * 9 - 1.2) + (n - 0.5) * 0.28
      const d = Math.hypot(nx, ny)
      const falloff = Math.pow(clamp((edge - d) / 0.4, 0, 1), 0.9)
      const a = clamp(falloff * (0.28 + n * 1.25), 0, 1)
      // Keep highlights below saturation so the shaders have real internal
      // luminance to light; a white disc cannot show billowing structure.
      const shade = clamp(0.18 + n * 1.1, 0, 1) * 255
      const i = (y * size + x) * 4
      img.data[i] = shade
      img.data[i + 1] = shade
      img.data[i + 2] = shade
      img.data[i + 3] = a * 255
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.NoColorSpace
  return tex
}

/** Basalt crust + glowing crack network. R = albedo, G = crack mask, B = macro. */
export function makeCrustTexture(size = 256) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const rnd = mulberry32(1234)
  const pts: [number, number][] = []
  for (let i = 0; i < 42; i++) pts.push([rnd() * size, rnd() * size])

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let f1 = 1e9
      let f2 = 1e9
      for (let k = 0; k < pts.length; k++) {
        let dx = Math.abs(x - pts[k][0])
        let dy = Math.abs(y - pts[k][1])
        dx = Math.min(dx, size - dx)
        dy = Math.min(dy, size - dy)
        const d = Math.hypot(dx, dy)
        if (d < f1) {
          f2 = f1
          f1 = d
        } else if (d < f2) f2 = d
      }
      const edge = f2 - f1
      const crack = Math.pow(clamp(1 - edge / 4.5, 0, 1), 0.8)
      const grain = fbm2(x / size * 22, y / size * 22, 4, 2.05, 0.5, 8)
      const macro = fbm2(x / size * 4, y / size * 4, 3, 2, 0.5, 21)
      const albedo = clamp(0.08 + grain * 0.16 + macro * 0.1, 0, 1)
      const i = (y * size + x) * 4
      img.data[i] = albedo * 255
      img.data[i + 1] = crack * (0.6 + grain * 0.4) * 255
      img.data[i + 2] = macro * 255
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.NoColorSpace
  return tex
}

/** Tileable ripple normal map for the sea surface. */
export function makeWaterNormal(size = 256) {
  // Smooth, low-frequency swell only. Fine noise here aliases into a visible
  // cross-hatch at any real viewing distance in this scene.
  const h = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2
      const v = (y / size) * Math.PI * 2
      let s = 0
      s += Math.sin(u * 2 + Math.sin(v) * 0.9) * 0.55
      s += Math.sin(v * 3 + Math.sin(u * 2) * 0.8) * 0.35
      s += Math.sin((u + v) * 2 + Math.cos(u - v) * 0.6) * 0.22
      h[y * size + x] = s
    }
  }
  return canvasTexture(size, (ctx) => {
    const img = ctx.createImageData(size, size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const l = h[y * size + ((x + size - 1) % size)]
        const r = h[y * size + ((x + 1) % size)]
        const d = h[((y + size - 1) % size) * size + x]
        const u = h[((y + 1) % size) * size + x]
        const nx = (l - r) * 1.1
        const ny = (d - u) * 1.1
        const len = Math.hypot(nx, ny, 1)
        const i = (y * size + x) * 4
        img.data[i] = ((nx / len) * 0.5 + 0.5) * 255
        img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255
        img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255
        img.data[i + 3] = 255
      }
    }
    ctx.putImageData(img, 0, 0)
  })
}

/** Seamless density field for the cloud deck (alpha channel). */
export function makeCloudField(size = 384) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const R1 = 2.7
  const R2 = 1.32
  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2
      // Torus mapping keeps the field seamless in both axes.
      const px = Math.cos(u) * R1 + Math.cos(v) * R2
      const py = Math.sin(u) * R1 + Math.sin(v) * R2
      const wx = fbm2(px * 1.3 + 4.1, py * 1.3, 3, 2.02, 0.5, 23) - 0.5
      const wy = fbm2(px * 1.3, py * 1.3 + 7.7, 3, 2.02, 0.5, 47) - 0.5
      let n = fbm2(px * 2.1 + wx * 1.1, py * 2.1 + wy * 1.1, 5, 2.06, 0.55, 91)
      // billow lobes: softer cores, crisper edges
      n = clamp((n - 0.34) / 0.5, 0, 1)
      n = n * n * (3 - 2 * n)
      const i = (y * size + x) * 4
      img.data[i] = 255
      img.data[i + 1] = 255
      img.data[i + 2] = 255
      img.data[i + 3] = Math.round(n * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.NoColorSpace
  tex.needsUpdate = true
  return tex
}

/** Billowy cumulus sprite. */
export function makeCloudTexture(size = 256) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const rnd = mulberry32(77)
  ctx.clearRect(0, 0, size, size)
  for (let i = 0; i < 34; i++) {
    const cx = size * (0.25 + rnd() * 0.5)
    const cy = size * (0.34 + rnd() * 0.34)
    const r = size * (0.08 + rnd() * 0.17)
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    g.addColorStop(0, 'rgba(255,255,255,0.55)')
    g.addColorStop(0.55, 'rgba(255,255,255,0.28)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
  }
  // soften the whole sprite
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/* ------------------------------------------------------------------ */
/* Asset library                                                       */
/* ------------------------------------------------------------------ */

function loadTexture(loader: THREE.TextureLoader, url: string, srgb: boolean) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
        resolve(tex)
      },
      undefined,
      () => reject(new Error(`texture failed: ${url}`)),
    )
  })
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`image failed: ${url}`))
    image.src = url
  })
}

/**
 * Pack three grayscale lava maps into one RGBA texture so the terrain shader
 * stays inside the WebGL2 fragment texture-unit budget. R = roughness,
 * G = ambient occlusion, B = displacement height.
 */
async function packLavaMaps(urls: { rough?: string; ao?: string; height?: string }) {
  if (!urls.rough || !urls.ao || !urls.height) return neutralPack()
  const [roughImg, aoImg, heightImg] = await Promise.all([
    loadImage(urls.rough), loadImage(urls.ao), loadImage(urls.height),
  ])
  const width = roughImg.naturalWidth || roughImg.width
  const height = roughImg.naturalHeight || roughImg.height
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const read = (image: HTMLImageElement) => {
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(image, 0, 0, width, height)
    return ctx.getImageData(0, 0, width, height).data
  }
  const rough = read(roughImg)
  const ao = read(aoImg)
  const relief = read(heightImg)
  const packed = ctx.createImageData(width, height)
  for (let i = 0; i < packed.data.length; i += 4) {
    packed.data[i] = rough[i]
    packed.data[i + 1] = ao[i]
    packed.data[i + 2] = relief[i]
    packed.data[i + 3] = 255
  }
  ctx.putImageData(packed, 0, 0)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.NoColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.needsUpdate = true
  return texture
}

function neutralPack() {
  const texture = new THREE.DataTexture(new Uint8Array([235, 255, 128, 255]), 1, 1, THREE.RGBAFormat)
  texture.colorSpace = THREE.NoColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.needsUpdate = true
  return texture
}

export class AssetLibrary {
  textures!: TextureSet
  manifest: Manifest | null = null
  puff!: THREE.Texture
  crust!: THREE.Texture
  columbia!: THREE.Texture
  iceHistory!: THREE.Texture
  missoula!: THREE.Texture
  geography!: THREE.Texture
  fractures!: THREE.Texture
  waterNormal!: THREE.Texture
  cloud!: THREE.Texture
  cloudField!: THREE.Texture
  private hdri = new Map<string, THREE.Texture>()
  private panoramas = new Map<string, THREE.Texture>()
  private probes = new Map<string, THREE.WebGLRenderTarget>()
  private pmrem: THREE.PMREMGenerator

  constructor(private renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer)
    this.pmrem.compileEquirectangularShader()
  }

  async init() {
    this.puff = makePuffTexture()
    this.crust = makeCrustTexture()
    const regionalField=(name:string)=>new THREE.TextureLoader().load(
      `${import.meta.env.BASE_URL}assets/dem/columbia-${name}.png`,texture=>{
        const canvas=document.createElement('canvas')
        canvas.width=texture.image.width
        canvas.height=texture.image.height
        const ctx=canvas.getContext('2d')!
        ctx.drawImage(texture.image,0,0)
        texture.userData.pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data
      })
    this.columbia=regionalField('flows')
    this.iceHistory=regionalField('ice')
    this.missoula=regionalField('missoula')
    this.geography=regionalField('geography')
    this.fractures=regionalField('cracks')
    for(const field of [this.columbia,this.geography,this.fractures,this.iceHistory,this.missoula]){
      field.flipY=false
      field.generateMipmaps=false
      field.minFilter=THREE.LinearFilter
    }
    this.waterNormal = makeWaterNormal()
    this.cloud = makeCloudTexture()
    this.cloudField = makeCloudField()

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy()
    const loader = new THREE.TextureLoader()
    const fallbackSpecs: Record<keyof TextureSet, [[number, number, number], number, number]> = {
      rock: [[74, 68, 60], 3, 1.4],
      basalt: [[38, 36, 34], 9, 1.2],
      ash: [[62, 58, 54], 15, 1.3],
      snow: [[232, 236, 240], 21, 0.35],
      sand: [[150, 134, 104], 27, 0.7],
      grass: [[74, 82, 52], 33, 1.2],
      forest: [[78, 67, 46], 35, 1.2],
      detail: [[96, 92, 86], 39, 1.8],
      lava: [[30, 34, 38], 45, 1.7],
    }

    let manifest: Manifest | null = null
    try {
      const res = await fetch('/assets/manifest.json', { cache: 'no-cache' })
      if (res.ok) manifest = (await res.json()) as Manifest
    } catch {
      /* offline: procedural fallbacks are fine */
    }
    this.manifest = manifest

    const entries = await Promise.all((Object.keys(fallbackSpecs) as (keyof TextureSet)[]).map(async (key) => {
      const entry = manifest?.textures?.[key]
      // Rock uses its matching photographed normal, not the aerial detail map.
      const needsNormal = key === 'rock' || key === 'detail' || key === 'forest' || key === 'sand' || key === 'lava'
      const tryLoad = (url: string | undefined, srgb: boolean) =>
        url ? loadTexture(loader, url, srgb).catch(() => null) : Promise.resolve(null)
      const [albedo, normal] = await Promise.all([
        tryLoad(entry?.albedo, true),
        needsNormal ? tryLoad(entry?.normal, false) : Promise.resolve(null),
      ])
      const [color, seed, contrast] = fallbackSpecs[key]
      const fallbackAlbedo = albedo ?? noiseCanvas(SIZE, seed, color, contrast)
      fallbackAlbedo.colorSpace = THREE.SRGBColorSpace
      const fallbackNormal = key === 'rock' || key === 'lava'
        ? rockNormalForPair(albedo, normal)
        : normal ?? (needsNormal ? proceduralNormal(SIZE, seed + 7, 1.4) : undefined)
      const packed = key === 'lava'
        ? await packLavaMaps(entry ?? {}).catch(() => neutralPack())
        : undefined
      const set: MapSet = { albedo: fallbackAlbedo, normal: fallbackNormal, packed }
      for (const t of [set.albedo, set.normal, set.packed]) {
        if (t) {
          t.anisotropy = Math.min(8, maxAniso)
          t.needsUpdate = true
        }
      }
      return [key, set] as const
    }))
    const result = {} as TextureSet
    for (const [key, set] of entries) result[key] = set
    this.textures = result
  }

  async envMap(key: string): Promise<THREE.Texture | null> {
    if (this.hdri.has(key)) return this.hdri.get(key)!
    const url = this.manifest?.hdri?.[key]
    if (!url) return null
    try {
      const loader = new HDRLoader()
      loader.setDataType(THREE.HalfFloatType)
      const tex = await loader.loadAsync(url)
      tex.mapping = THREE.EquirectangularReflectionMapping
      const rt = this.pmrem.fromEquirectangular(tex)
      this.panoramas.set(key, tex)
      this.probes.set(key, rt)
      this.hdri.set(key, rt.texture)
      return rt.texture
    } catch {
      return null
    }
  }

  skyPanorama(key: string) { return this.panoramas.get(key) ?? null }

  dispose() {
    this.pmrem.dispose()
    for (const probe of this.probes.values()) probe.dispose()
    for (const t of this.panoramas.values()) t.dispose()
    this.probes.clear()
    this.panoramas.clear()
    this.hdri.clear()
    const textures = new Set<THREE.Texture>()
    for (const set of Object.values(this.textures ?? {})) {
      for (const texture of [set.albedo, set.normal, set.packed]) {
        if (texture) textures.add(texture)
      }
    }
    for (const texture of [this.puff, this.crust, this.columbia, this.geography, this.fractures, this.iceHistory, this.missoula, this.waterNormal, this.cloud, this.cloudField]) {
      if (texture) textures.add(texture)
    }
    for (const texture of textures) texture.dispose()
  }
}
