import { ENVIRONMENTS } from './data'

export const AO_SIZE=1024
const maps=new Map<string,Uint8Array>()

export function terrainAO(id:string) { return maps.get(id) }

export async function loadTerrainAO() {
  await Promise.all(ENVIRONMENTS.map(async ({id})=>{
    if(id==='columbia')return // Regional relief changes with the geological clock.
    try {
      const response=await fetch(`${import.meta.env.BASE_URL}assets/ao/${id}.bin`)
      if (!response.ok) throw new Error(response.statusText)
      const pixels=new Uint8Array(await response.arrayBuffer())
      if (pixels.length!==AO_SIZE**2) throw new Error('Invalid AO dimensions')
      maps.set(id,pixels)
    } catch (err) {
      console.warn(`[ao] ${id} unavailable`,err)
    }
  }))
}
