import { clamp, fbm2, smoothstep } from '../lib/noise'

/** A compact sampled cut following the breached crater floor, not a round bore. */
export function makeVentExcavation(radius: number, height: (x: number, z: number) => number, rotation = 0) {
  const cos = Math.cos(rotation), sin = Math.sin(rotation)
  const localHeight = (x: number, z: number) => height(x * cos - z * sin, x * sin + z * cos)
  const size = 129, extent = radius * 2.2, step = extent * 2 / (size - 1)
  const data = new Float32Array(size * size)
  const floor = localHeight(0, 0) - radius * 0.33
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = -extent + i * step, z = -extent + j * step
      const u=x/radius,v=z/radius
      if(Math.abs(u)>.94 || v>.75 || v< -1.75) continue
      // Collapse the dome and part of the already breached wall together.
      // The original apron beyond the slump supplies the downstream relief.
      const blocks=fbm2(u*4,v*4,3,2,.52,29)-.5
      const rough=fbm2(u*10,v*10,2,2,.5,37)-.5
      const q=Math.hypot((u+.08*v+.13*blocks)/.68,(v+.19)/.76)
      const bowl=1-smoothstep(.45,1.15,q+.14*blocks)
      const apron=(1-smoothstep(.29,.79,Math.abs(u+.09*v)+.1*blocks))*
        smoothstep(.08,.46,-v)*(1-smoothstep(.65,1.55,-v))
      const edge=Math.max(bowl,apron)
      if(!edge) continue
      // Offset, lobate floor with remnant rock shoulders. The lake intersects
      // these heights, so embayments and spill points share the same geology.
      const relief=(u+.085+.12*blocks)**2*.29+(v-.045)**2*.54
      const sill=.093+.065*u*u+.028*v
      const bed=floor+radius*(Math.min(relief,sill)+.092*blocks+.038*rough)
      data[j*size+i]=Math.max(0,localHeight(x,z)-bed)*edge
    }
  }
  return ventFromSamples(data,extent,rotation)
}

export function ventFromSamples(data:Float32Array,extent:number,rotation:number) {
  const size=Math.sqrt(data.length),step=extent*2/(size-1)
  const cos=Math.cos(rotation),sin=Math.sin(rotation)
  return {
    extent,data,
    depth(worldX: number, worldZ: number) {
      const x = worldX * cos + worldZ * sin, z = -worldX * sin + worldZ * cos
      if (Math.abs(x) >= extent || Math.abs(z) >= extent) return 0
      const fx = (x + extent) / step, fz = (z + extent) / step
      const i = clamp(Math.floor(fx), 0, size - 2), j = clamp(Math.floor(fz), 0, size - 2)
      const tx = fx - i, tz = fz - j
      const a = data[j * size + i], b = data[j * size + i + 1]
      const c = data[(j + 1) * size + i], d = data[(j + 1) * size + i + 1]
      return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz
    },
  }
}
