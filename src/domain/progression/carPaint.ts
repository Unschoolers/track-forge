import { isCarId, type CarId } from '@/domain/model'

export const PAINT_COLORS = {
  violet: { label: 'Violet', hue: 275, swatch: '#a65bdf', cost: 10 },
  teal: { label: 'Teal', hue: 175, swatch: '#22c5b3', cost: 10 },
  rose: { label: 'Rose', hue: 330, swatch: '#e65c9e', cost: 10 },
  orange: { label: 'Orange', hue: 27, swatch: '#ee893d', cost: 10 },
} as const

export type PaintColor = keyof typeof PAINT_COLORS
export type PaintChoice = 'factory' | PaintColor
export interface CarPaint {
  readonly owned: readonly PaintColor[]
  readonly equipped: PaintChoice
}
export type PaintGarage = Readonly<Partial<Record<CarId, CarPaint>>>

export const FACTORY_PAINT: CarPaint = { owned: [], equipped: 'factory' }
export function isPaintColor(value: unknown): value is PaintColor {
  return typeof value === 'string' && Object.hasOwn(PAINT_COLORS, value)
}

export function getCarPaint(garage: PaintGarage | undefined, car: CarId): CarPaint {
  return garage?.[car] ?? FACTORY_PAINT
}

export function selectCarPaint(garage: PaintGarage | undefined, balance: number, car: CarId, choice: PaintChoice):
  { readonly garage: PaintGarage; readonly balance: number } | null {
  if (!isCarId(car) || (choice !== 'factory' && !isPaintColor(choice))) return null
  const current = getCarPaint(garage, car)
  if (choice === current.equipped) return { garage: garage ?? {}, balance }
  const owned = choice === 'factory' || current.owned.includes(choice)
  const cost = owned || choice === 'factory' ? 0 : PAINT_COLORS[choice].cost
  if (cost > balance) return null
  return {
    balance: balance - cost,
    garage: { ...garage, [car]: {
      owned: owned || choice === 'factory' ? current.owned : [...current.owned, choice],
      equipped: choice,
    } },
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** An equipped paid paint must have been purchased for this exact car. */
export function decodePaintGarage(value: unknown): PaintGarage | null {
  if (!object(value)) return null
  const garage: Partial<Record<CarId, CarPaint>> = {}
  for (const [car, paint] of Object.entries(value)) {
    if (!isCarId(car) || !object(paint) || !Array.isArray(paint.owned) ||
        paint.owned.length > Object.keys(PAINT_COLORS).length || !paint.owned.every(isPaintColor) ||
        new Set(paint.owned).size !== paint.owned.length) return null
    const equipped = paint.equipped
    if (equipped !== 'factory' && (!isPaintColor(equipped) || !paint.owned.includes(equipped))) return null
    garage[car] = { owned: paint.owned, equipped }
  }
  return garage
}
