import { paintKeyedPixels, type Pigment } from '../keyedPaint'

const PALETTE = [
  { name: 'Honey', red: .95, green: .64, blue: .31 },
  { name: 'Petal', red: .97, green: .56, blue: .64 },
  { name: 'Cocoa', red: .62, green: .40, blue: .27 },
  { name: 'Mint', red: .38, green: .84, blue: .70 },
  { name: 'Cream', red: .96, green: .90, blue: .73 },
  { name: 'Lavender', red: .66, green: .59, blue: .94 },
] as const satisfies readonly Pigment[]

export const PLUSH_FINISHES = PALETTE.length

export function plushFinishName(finish: number): string {
  return (PALETTE[finish] ?? PALETTE[0]).name
}

export function paintPlushPixels(data: Uint8ClampedArray, finish: number): void {
  paintKeyedPixels(data, PALETTE[finish] ?? PALETTE[0])
}
