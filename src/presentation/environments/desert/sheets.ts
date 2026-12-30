import walls from '@/assets/baked/environments/scenery/desert-walls.webp?url&no-inline'
import habitat from '@/assets/baked/environments/scenery/desert-habitat.webp?url&no-inline'
import outposts from '@/assets/baked/environments/scenery/desert-outposts.webp?url&no-inline'
import strip from '@/assets/baked/environments/scenery/desert-strip.webp?url&no-inline'
import { paintKeyedPixels, type Pigment } from '../keyedPaint'

const GRID = { columns: 4, cell: 256 }
export const DESERT_SHEETS = {
  walls: { id: 'desert-walls', url: walls, columns: 1, rows: 1, cell: GRID.cell },
  habitat: { id: 'desert-habitat', url: habitat, ...GRID, rows: 4 },
  strip: { id: 'desert-strip', url: strip, ...GRID, rows: 2 },
  outposts: { id: 'desert-outposts', url: outposts, ...GRID, rows: 6 },
} as const

export const OUTPOST_PALETTE = [
  { name: 'Vermilion', red: .98, green: .18, blue: .07 },
  { name: 'Turquoise', red: .04, green: .72, blue: .77 },
  { name: 'Saffron', red: 1, green: .68, blue: .13 },
  { name: 'Lapis', red: .12, green: .32, blue: .85 },
  { name: 'Sage', red: .42, green: .65, blue: .32 },
  { name: 'Ivory', red: .97, green: .88, blue: .66 },
] as const satisfies readonly Pigment[]

export function outpostPigment(finish: number): Pigment {
  const pigment = OUTPOST_PALETTE[finish]
  if (!pigment) throw new Error('Unknown Desert finish')
  return pigment
}

export function paintOutpost(data: Uint8ClampedArray, finish: number): void {
  paintKeyedPixels(data, outpostPigment(finish))
}
