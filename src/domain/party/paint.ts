export const PAINT_COLUMNS = 96
export const PAINT_ROWS = 48
const CELL_COUNT = PAINT_COLUMNS * PAINT_ROWS
const SYMBOLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const HEX_LENGTH = 6
const HEX_RADIX = 16
export const PAINT_PALETTE_HEX_LENGTH = HEX_LENGTH * (SYMBOLS.length - 1)
const COLOR_PATTERN = /^[0-9a-f]+$/
const CELL_PATTERN = /^[A-Za-z0-9_-]+$/
/** Index zero is always the stock body. */
export const EMPTY_PARTY_PAINT = `${'0'.repeat(PAINT_PALETTE_HEX_LENGTH)}${SYMBOLS.charAt(0).repeat(CELL_COUNT)}`

export function isPartyPaint(data: unknown): data is string {
  return typeof data === 'string' && data.length === EMPTY_PARTY_PAINT.length &&
    COLOR_PATTERN.test(data.slice(0, PAINT_PALETTE_HEX_LENGTH)) && CELL_PATTERN.test(data.slice(PAINT_PALETTE_HEX_LENGTH))
}

export class PaintGrid {
  readonly palette = new Uint32Array(SYMBOLS.length)
  readonly cells = new Uint8Array(CELL_COUNT)

  color(hex: string) {
    const value = Number.parseInt(hex.slice(1), HEX_RADIX)
    const match = this.palette.indexOf(value, 1)
    if (match > 0) return match
    const occupied = new Set(this.cells)
    const free = this.palette.findIndex((_, index) => index > 0 && !occupied.has(index))
    if (free > 0) {
      this.palette[free] = value
      return free
    }
    // Never recolor an existing stroke to make room for a new eyedropper sample.
    let best = 1
    let nearest = Infinity
    for (let i = 1; i < this.palette.length; i++) {
      const distance = rgbDistance(value, this.palette[i] ?? 0)
      if (distance < nearest) { best = i; nearest = distance }
    }
    return best
  }

  encode() {
    let data = ''
    for (let i = 1; i < this.palette.length; i++) {
      data += (this.palette[i] ?? 0).toString(HEX_RADIX).padStart(HEX_LENGTH, '0')
    }
    for (const cell of this.cells) data += SYMBOLS.charAt(cell)
    return data
  }

  apply(data: string) {
    if (!isPartyPaint(data)) return false
    for (let i = 1; i < this.palette.length; i++) {
      this.palette[i] = Number.parseInt(data.slice((i - 1) * HEX_LENGTH, i * HEX_LENGTH), HEX_RADIX)
    }
    for (let i = 0; i < CELL_COUNT; i++) this.cells[i] = SYMBOLS.indexOf(data.charAt(PAINT_PALETTE_HEX_LENGTH + i))
    return true
  }
}

export const PAINT_RGB = { redShift: 16, greenShift: 8, mask: 255 } as const
const CHANNEL_SHIFTS = [PAINT_RGB.redShift, PAINT_RGB.greenShift, 0]
function rgbDistance(a: number, b: number) {
  let total = 0
  for (const bits of CHANNEL_SHIFTS) {
    const delta = ((a >> bits) & PAINT_RGB.mask) - ((b >> bits) & PAINT_RGB.mask)
    total += delta * delta
  }
  return total
}
