import type { CarId } from '../carId.js'

// Stable paint IDs retain row-major atlas order and persisted ownership.
// The visual ID selects the displayed atlas cell and render material independently.
export const PAINT_COLORS = {
  green: { visualId: 'black', label: 'Black', hue: 0, swatch: '#222832' },
  blue: { visualId: 'blue', label: 'Blue', hue: 215, swatch: '#267cff' },
  red: { visualId: 'red', label: 'Red', hue: 0, swatch: '#f23c42' },
  yellow: { visualId: 'yellow', label: 'Yellow', hue: 54, swatch: '#f6da36' },
  orange: { visualId: 'orange', label: 'Orange', hue: 27, swatch: '#ee893d' },
  violet: { visualId: 'violet', label: 'Violet', hue: 275, swatch: '#a65bdf' },
  teal: { visualId: 'teal', label: 'Teal', hue: 165, swatch: '#22c5b3' },
  rose: { visualId: 'rose', label: 'Rose', hue: 330, swatch: '#e65c9e' },
  lime: { visualId: 'cyan', label: 'Cyan', hue: 192, swatch: '#25c8f7' },
  cyan: { visualId: 'lime', label: 'Lime', hue: 82, swatch: '#a7e82d' },
  magenta: { visualId: 'magenta', label: 'Magenta', hue: 302, swatch: '#ef38d9' },
  white: { visualId: 'white', label: 'White', hue: 0, swatch: '#f7f8fa' },
  black: { visualId: 'green', label: 'Green', hue: 120, swatch: '#32d65a' },
  silver: { visualId: 'silver', label: 'Silver', hue: 0, swatch: '#b9c3cf' },
  gold: { visualId: 'gold', label: 'Gold', hue: 42, swatch: '#dca741' },
  turquoise: { visualId: 'turquoise', label: 'Turquoise', hue: 180, swatch: '#37dfd4' },
} as const

export type PaintColor = keyof typeof PAINT_COLORS

/** Choose the displayed factory hue without treating the car ID as a cosmetic slot. */
export function factoryPaintId(car: CarId): PaintColor {
  const paint = (Object.keys(PAINT_COLORS) as PaintColor[]).find(id => PAINT_COLORS[id].visualId === car)
  if (!paint) throw new Error('Factory car has no matching paint color')
  return paint
}

export function isPaintColor(value: unknown): value is PaintColor {
  return typeof value === 'string' && Object.hasOwn(PAINT_COLORS, value)
}
