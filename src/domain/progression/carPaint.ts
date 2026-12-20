import type { SeasonalFeature } from './seasonalFeature.js'
import { CAR_IDS, isCarId, type CarId } from '../carId.js'
import { weeklyCalendar } from '../race/weeklyEvents.js'

import { isPaintColor, PAINT_COLORS, type PaintColor } from './paintColors.js'
export { isPaintColor, PAINT_COLORS, type PaintColor } from './paintColors.js'
export type PaintChoice = 'factory' | PaintColor
export const PAINT_IDS = Object.keys(PAINT_COLORS) as PaintColor[]
export const CAR_PALETTE = {
  red: ['rose', 'magenta', 'orange', 'gold'],
  blue: ['cyan', 'turquoise', 'violet', 'silver'],
  green: ['lime', 'teal', 'green', 'yellow'],
  yellow: ['white', 'black', 'red', 'blue'],
} as const satisfies Record<CarId, readonly PaintColor[]>
// Palette order defines the four rarity tiers. Keep PAINT_IDS in atlas order.
export const PAINT_RARITIES = ['Common', 'Uncommon', 'Rare', 'Super rare'] as const
const PAINT_UNLOCK_COSTS = [80, 50, 30, 15] as const

/** Each paint color belongs to one car palette, independent of the event objective. */
export function paintOwner(paint: PaintColor): CarId {
  const owner = CAR_IDS.find(car => CAR_PALETTE[car].some(color => color === paint))
  if (!owner) throw new Error('Paint color has no owning car palette')
  return owner
}

/** A paint's rarity and unlock price follow its position in the exclusive palette. */
export function paintUnlockCost(car: CarId, paint: PaintColor): number | undefined {
  const palette: readonly PaintColor[] = CAR_PALETTE[car]
  return PAINT_UNLOCK_COSTS[palette.indexOf(paint)]
}

export const WEEKLY_PAINT_BOOST_FEATURE = {
  kind: 'paint-boost', gifting: 'not-giftable', id: 'featured-paint',
  definition: { normal: [70, 20, 9, 1], featured: [68, 20, 9, 3] },
  preview: { mode: 'featured-car' },
} as const satisfies SeasonalFeature<'paint-boost'>
/** Weekly IDs are the Monday UTC day IDs produced by periodIds. */
export function featuredPaintCar(weeklyId: number): CarId {
  return weeklyCalendar.featuredCar(weeklyId)
}

function paintDropRates(car: CarId, featured: CarId): readonly number[] {
  return car === featured ? WEEKLY_PAINT_BOOST_FEATURE.definition.featured : WEEKLY_PAINT_BOOST_FEATURE.definition.normal
}

export function paintRarity(car: CarId, paint: PaintColor) {
  const palette: readonly PaintColor[] = CAR_PALETTE[car]
  return PAINT_RARITIES[palette.indexOf(paint)]
}

/** Conditional rate after the uniformly selected car; legacy paints have no new unlock rate. */
export function paintDropRate(car: CarId, paint: PaintColor, featured: CarId): number | undefined {
  const palette: readonly PaintColor[] = CAR_PALETTE[car]
  return paintDropRates(car, featured)[palette.indexOf(paint)]
}

export type PaintInventory = Readonly<Record<PaintColor, number>>

export const PAINT_CONVERSION_V2_COST = 10
export const PAINT_CONVERSION_COST = PAINT_CONVERSION_V2_COST

/** Batch counts must also have an exactly representable total price. */
export function isPaintConversionBatchCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 &&
    Number.isSafeInteger(value * PAINT_CONVERSION_COST)
}

export function maxPaintConversionBatches(available: number): number {
  if (!Number.isSafeInteger(available) || available < 0) return 0
  return Math.floor(available / PAINT_CONVERSION_COST)
}

/** Only the immediately higher rarity in this car's exclusive palette. */
export function nextPaintRarity(car: CarId, color: PaintColor): PaintColor | undefined {
  const palette: readonly PaintColor[] = CAR_PALETTE[car]
  const index = palette.indexOf(color)
  return index < 0 ? undefined : palette[index + 1]
}

export function eligiblePaintConversionTarget(garage: PaintGarage | undefined, inventory: PaintInventory, car: CarId, color: PaintColor): PaintColor | undefined {
  if (!isCarId(car) || !isPaintColor(color) || !getCarPaint(garage, car).owned.includes(color) ||
      maxPaintConversionBatches(inventory[color]) < 1) return undefined
  return nextPaintRarity(car, color)
}

export function convertPaintCans(inventory: PaintInventory, car: CarId, color: PaintColor, garage: PaintGarage | undefined, batches = 1): PaintInventory | null {
  if (!isPaintConversionBatchCount(batches)) return null
  const target = eligiblePaintConversionTarget(garage, inventory, car, color)
  if (!target || maxPaintConversionBatches(inventory[color]) < batches ||
      !Number.isSafeInteger(inventory[target]) || inventory[target] < 0 ||
      !Number.isSafeInteger(inventory[target] + batches)) return null
  return { ...inventory, [color]: inventory[color] - PAINT_CONVERSION_COST * batches, [target]: inventory[target] + batches }
}

export function createPaintInventory(count = 0): PaintInventory {
  const inventory = Object.fromEntries(PAINT_IDS.map(color => [color, count])) as Record<PaintColor, number>
  return inventory
}

export function paintTotal(inventory: PaintInventory): number {
  return PAINT_IDS.reduce((sum, color) => sum + inventory[color], 0)
}

export function decodePaintInventory(value: unknown): PaintInventory | null {
  if (!object(value) || Object.keys(value).length !== PAINT_IDS.length) return null
  const inventory = { ...createPaintInventory() }
  for (const color of PAINT_IDS) {
    const count = value[color]
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return null
    inventory[color] = count
  }
  return Number.isSafeInteger(paintTotal(inventory)) ? inventory : null
}

export function addRandomCans(inventory: PaintInventory, count: number, random: () => number, featured: CarId, featuredOnly = false): PaintInventory {
  const next = { ...inventory }
  const cars: readonly CarId[] = featuredOnly ? [featured] : CAR_IDS
  for (let i = 0; i < count; i++) {
    const value = random()
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error('Invalid paint reward random value')
    // One uniform draw: 100 equally likely tickets per eligible car, then its rarity weights.
    const bucket = Math.floor(value * cars.length * 100)
    const car = cars[Math.floor(bucket / 100)]
    if (!car) throw new Error('Invalid paint reward car')
    let ticket = bucket % 100
    for (const [index, rate] of paintDropRates(car, featured).entries()) {
      ticket -= rate
      if (ticket >= 0) continue
      const color = CAR_PALETTE[car][index]
      if (!color) throw new Error('Invalid paint reward rarity')
      next[color]++
      break
    }
  }
  return next
}

export interface PaintReward {
  readonly color: PaintColor
  readonly count: number
}

/** Exact, grouped receipt from a committed inventory transition; never the particle sample. */
export function paintRewardSummary(before: PaintInventory, after: PaintInventory): PaintReward[] {
  return PAINT_IDS.flatMap(color => {
    const count = after[color] - before[color]
    return count > 0 ? [{ color, count }] : []
  })
}

export function receivedPaint(before: PaintInventory, after: PaintInventory): PaintColor[] {
  return PAINT_IDS.flatMap(color => Array.from({ length: Math.max(0, Math.min(5, after[color] - before[color])) }, () => color))
}

export interface CarPaint {
  readonly owned: readonly PaintColor[]
  readonly equipped: PaintChoice
}
export type PaintGarage = Readonly<Partial<Record<CarId, CarPaint>>>

export const FACTORY_PAINT: CarPaint = { owned: [], equipped: 'factory' }
export function getCarPaint(garage: PaintGarage | undefined, car: CarId): CarPaint {
  return garage?.[car] ?? FACTORY_PAINT
}

export function selectCarPaint(garage: PaintGarage | undefined, inventory: PaintInventory, car: CarId, choice: PaintChoice):
  { readonly garage: PaintGarage; readonly inventory: PaintInventory } | null {
  if (!isCarId(car) || (choice !== 'factory' && !isPaintColor(choice))) return null
  const current = getCarPaint(garage, car)
  if (choice === current.equipped) return { garage: garage ?? {}, inventory }
  if (choice === 'factory' || current.owned.includes(choice)) {
    return { inventory, garage: { ...garage, [car]: { ...current, equipped: choice } } }
  }
  const cost = paintUnlockCost(car, choice)
  if (cost === undefined || inventory[choice] < cost) return null
  return {
    inventory: { ...inventory, [choice]: inventory[choice] - cost },
    garage: { ...garage, [car]: { owned: [...current.owned, choice], equipped: choice } },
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

export function paintEffectTier(car: CarId, paint: PaintChoice): 'neon' | 'glitter' | undefined {
  if (paint === 'factory') return undefined
  const rarity = paintRarity(car, paint)
  if (rarity === 'Super rare') return 'glitter'
  if (rarity === 'Rare') return 'neon'
  return undefined
}

/** Auto follows the equipped finish. Changing bodywork never changes eligibility. */
export function resolvePaintNeon(car: CarId, paint: PaintChoice, neonColor?: PaintColor): PaintColor | undefined {
  if (paint === 'factory' || !paintEffectTier(car, paint)) return undefined
  return neonColor ?? paint
}
