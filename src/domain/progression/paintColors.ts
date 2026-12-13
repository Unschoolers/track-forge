// Row-major order matches the 4×4 spray-can sprite atlas.
export const PAINT_COLORS = {
  green: { label: 'Green', hue: 120, swatch: '#32d65a' },
  blue: { label: 'Blue', hue: 215, swatch: '#267cff' },
  red: { label: 'Red', hue: 0, swatch: '#f23c42' },
  yellow: { label: 'Yellow', hue: 54, swatch: '#f6da36' },
  orange: { label: 'Orange', hue: 27, swatch: '#ee893d' },
  violet: { label: 'Violet', hue: 275, swatch: '#a65bdf' },
  teal: { label: 'Teal', hue: 165, swatch: '#22c5b3' },
  rose: { label: 'Rose', hue: 330, swatch: '#e65c9e' },
  lime: { label: 'Cyan', hue: 192, swatch: '#25c8f7' },
  cyan: { label: 'Lime', hue: 82, swatch: '#a7e82d' },
  magenta: { label: 'Magenta', hue: 302, swatch: '#ef38d9' },
  white: { label: 'White', hue: 0, swatch: '#f7f8fa' },
  black: { label: 'Black', hue: 0, swatch: '#222832' },
  silver: { label: 'Silver', hue: 0, swatch: '#b9c3cf' },
  gold: { label: 'Gold', hue: 42, swatch: '#dca741' },
  turquoise: { label: 'Turquoise', hue: 180, swatch: '#37dfd4' },
} as const

export type PaintColor = keyof typeof PAINT_COLORS

export function isPaintColor(value: unknown): value is PaintColor {
  return typeof value === 'string' && Object.hasOwn(PAINT_COLORS, value)
}
