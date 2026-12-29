import { isMagentaPaint } from '../paintKey'

export interface Pigment {
  readonly name: string
  readonly red: number
  readonly green: number
  readonly blue: number
}

const STRIDE = 4
const BLUE = 2
const ALPHA = 3
const HALF = .5

/** Mix shaded pigment in place during stamp baking. A column palette lets one
 * sprite contain multiple paint regions without allocating a mask per finish. */
export function paintKeyedPixels(data: Uint8ClampedArray, color: Pigment, columns?: readonly Pigment[]): void {
  for (let i = 0; i < data.length; i += STRIDE) {
    if (!data[i + ALPHA]) continue
    const red = data[i] ?? 0, green = data[i + 1] ?? 0, blue = data[i + BLUE] ?? 0
    if (!isMagentaPaint(red, green, blue)) continue
    const pigment = columns?.[i / STRIDE % columns.length] ?? color
    const range = (red + blue) * HALF - green
    data[i] = green + range * pigment.red
    data[i + 1] = green + range * pigment.green
    data[i + BLUE] = green + range * pigment.blue
  }
}
