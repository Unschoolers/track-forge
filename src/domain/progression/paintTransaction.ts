import { isCarId, type CarId } from '../carId.js'
import { PAINT_CONVERSION_V2_COST, nextPaintRarity, PAINT_IDS, isPaintColor, paintOwner, paintRarity, isPaintConversionBatchCount, type PaintColor, type PaintInventory } from './carPaint.js'

import { MAX_DRIVER_LEVEL, driverLevelRewardCans } from './driverXp.js'
import { isShopOperationId } from './shopOperationId.js'

export interface DriverRewardLevels {
  readonly from: number
  readonly to: number
  /** Absent means the historical uncapped policy. */
  readonly policy?: 2
}

const PAINT_TRANSACTION_TYPES = ['opening-balance', 'quest-reward', 'paint-purchase', 'inbox-gift', 'paint-conversion', 'driver-level-reward', 'live-event-reward', 'shop-sale'] as const
export type PaintTransactionType = typeof PAINT_TRANSACTION_TYPES[number]

function isTransactionType(value: unknown): value is PaintTransactionType {
  return PAINT_TRANSACTION_TYPES.some(type => type === value)
}
export interface ShopSaleCredit {
  readonly rate: number
  readonly credited: number
}

export interface PaintTransaction {
  readonly id: string
  readonly kind: 'paint-transaction'
  readonly schemaVersion: 1
  readonly sequence: number
  readonly timestamp: number
  /** Historical eligibility timestamp for a recovered quest; timestamp remains actual delivery. */
  readonly earnedAt?: number
  readonly type: PaintTransactionType
  readonly sourceId: string
  readonly economyVersion: 1
  readonly delta: Readonly<Partial<Record<PaintColor, number>>>
  readonly driverLevels?: DriverRewardLevels
  readonly shopSale?: ShopSaleCredit
  readonly legacyImported?: boolean
}

export function paintDelta(before: PaintInventory, after: PaintInventory): PaintTransaction['delta'] {
  return Object.fromEntries(PAINT_IDS.flatMap(color => {
    const amount = after[color] - before[color]
    return amount ? [[color, amount]] : []
  }))
}

function integerInRange(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
}

function validEarnedAt(earnedAt: unknown, type: unknown, timestamp: number): boolean {
  return earnedAt === undefined || (type === 'quest-reward' && integerInRange(earnedAt, 0, timestamp))
}

function decodePaintDelta(raw: unknown, type: PaintTransaction['type']): PaintTransaction['delta'] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const debit = type === 'paint-purchase' || type === 'shop-sale'
  const delta: Partial<Record<PaintColor, number>> = {}
  for (const [color, amount] of Object.entries(raw)) {
    if (!isPaintColor(color) || typeof amount !== 'number' || !Number.isSafeInteger(amount) || !amount ||
        (type !== 'paint-conversion' && (debit ? amount > 0 : amount < 0))) return null
    delta[color] = amount
  }
  if (type !== 'opening-balance' && !Object.keys(delta).length) return null
  return delta
}

function decodeDriverRewardLevels(value: unknown): DriverRewardLevels | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  if (!integerInRange(v.from, 0) || !integerInRange(v.to, v.from + 1, MAX_DRIVER_LEVEL)) return undefined
  if (v.policy !== undefined && v.policy !== 2) return undefined
  return { from: v.from, to: v.to, ...(v.policy === 2 ? { policy: 2 as const } : {}) }
}

export function validDriverLevelReward(sourceId: string, delta: PaintTransaction['delta'], levels: unknown): boolean {
  const range = decodeDriverRewardLevels(levels)
  if (!range || range.from !== range.to - 1 || sourceId !== `driver:level:${range.to}`) return false
  const amounts = Object.values(delta)
  return amounts.every(amount => typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0) &&
    amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0) === driverLevelRewardCans(range.from, range.to, range.policy ?? 1)
}

function decodeRewardMetadata(type: PaintTransactionType, sourceId: string, delta: PaintTransaction['delta'], rawLevels: unknown): Pick<PaintTransaction, 'driverLevels'> | null {
  if (type === 'paint-conversion' && !validPaintConversion(sourceId, delta)) return null
  if (type === 'live-event-reward' && !validLiveEventReward(sourceId, delta)) return null
  const driverLevels = decodeDriverRewardLevels(rawLevels)
  if (type === 'driver-level-reward' && !validDriverLevelReward(sourceId, delta, driverLevels)) return null
  return driverLevels ? { driverLevels } : {}
}

function validTransactionId(id: unknown, type: PaintTransactionType, sourceId: string): id is string {
  if (type === 'paint-conversion' || type === 'shop-sale') return id === `paint:${sourceId}`
  return typeof id === 'string' && id.startsWith('paint:')
}

export function validShopSale(sourceId: string, delta: PaintTransaction['delta'], credit: unknown): credit is ShopSaleCredit {
  if (!sourceId.startsWith('shop:') || !isShopOperationId(sourceId.slice(5)) || !credit || typeof credit !== 'object' || Array.isArray(credit)) return false
  const { rate, credited } = credit as Record<string, unknown>
  if (!integerInRange(rate, 1) || !integerInRange(credited, 1) || Object.keys(credit).length !== 2) return false
  let cans = 0
  for (const [color, amount] of Object.entries(delta)) {
    if (!isPaintColor(color) || paintRarity(paintOwner(color), color) !== 'Super rare' || typeof amount !== 'number' || !integerInRange(-amount, 1)) return false
    cans -= amount
  }
  return Number.isSafeInteger(cans) && cans * rate === credited
}

function decodeSaleMetadata(type: PaintTransactionType, sourceId: string, delta: PaintTransaction['delta'], credit: unknown): Pick<PaintTransaction, 'shopSale'> | null {
  if (type !== 'shop-sale') return credit === undefined ? {} : null
  if (!validShopSale(sourceId, delta, credit)) return null
  return { shopSale: { rate: credit.rate, credited: credit.credited } }
}

export function decodePaintTransaction(value: unknown): PaintTransaction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (v.kind !== 'paint-transaction' || v.schemaVersion !== 1 || v.economyVersion !== 1 ||
      !integerInRange(v.sequence, 1) ||
      !integerInRange(v.timestamp, 0, 8_640_000_000_000_000) ||
      !validEarnedAt(v.earnedAt, v.type, v.timestamp) ||
      typeof v.sourceId !== 'string' || !v.sourceId ||
      !isTransactionType(v.type) || !validTransactionId(v.id, v.type, v.sourceId)) return null
  const delta = decodePaintDelta(v.delta, v.type)
  if (!delta) return null
  const metadata = decodeRewardMetadata(v.type, v.sourceId, delta, v.driverLevels)
  const sale = decodeSaleMetadata(v.type, v.sourceId, delta, v.shopSale)
  if (!metadata || !sale) return null
  return { id: v.id, kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1, sequence: v.sequence,
    timestamp: v.timestamp, ...(typeof v.earnedAt === 'number' ? { earnedAt: v.earnedAt } : {}), type: v.type, sourceId: v.sourceId, delta, ...metadata, ...sale, ...(v.legacyImported === true ? { legacyImported: true } : {}) }
}


// Receipt identity includes the policy so a retry cannot acknowledge a different price.
export function paintConversionSourceId(car: CarId, color: PaintColor, revision: number, batches = 1): string {
  if (!isCarId(car) || !isPaintColor(color) || !nextPaintRarity(car, color) ||
      !integerInRange(revision, 1) || !isPaintConversionBatchCount(batches)) {
    throw new RangeError('Invalid paint conversion identity')
  }
  return batches === 1 ? `convert-v2:${car}:${color}:${revision}` : `convert-v3:${car}:${color}:${revision}:${batches}`
}

function conversionReceiptTerms(sourceId: string): { car: CarId; color: PaintColor; cost: number; batches: number } | null {
  if (typeof sourceId !== 'string') return null
  const [prefix, car, color, revision, batch, ...extra] = sourceId.split(':')
  if (!isCarId(car) || !isPaintColor(color) || !revision || !/^[1-9][0-9]*$/.test(revision) ||
      !integerInRange(Number(revision), 1) || extra.length) return null
  if (prefix === 'convert-v3') {
    if (!batch || !/^[1-9][0-9]*$/.test(batch)) return null
    const batches = Number(batch)
    return isPaintConversionBatchCount(batches) && batches > 1 ? { car, color, cost: PAINT_CONVERSION_V2_COST, batches } : null
  }
  if (batch !== undefined) return null
  if (prefix === 'convert-v2') return { car, color, cost: PAINT_CONVERSION_V2_COST, batches: 1 }
  return prefix === 'convert' ? { car, color, cost: 100, batches: 1 } : null
}

/** A conversion receipt binds the selected color, revision, batch count and price policy. */
export function validPaintConversion(sourceId: string, delta: PaintTransaction['delta']): boolean {
  const terms = conversionReceiptTerms(sourceId)
  if (!terms || !delta || typeof delta !== 'object' || Array.isArray(delta)) return false
  const target = nextPaintRarity(terms.car, terms.color)
  return !!target && Object.keys(delta).length === 2 &&
    delta[terms.color] === -terms.cost * terms.batches && delta[target] === terms.batches
}

/** A live challenge receipt contains one exact positive paint award for one immutable event. */
export function validLiveEventReward(sourceId: string, delta: PaintTransaction['delta']): boolean {
  if (!/^event:[A-Za-z0-9:_-]{1,128}$/.test(sourceId) || Object.keys(delta).length !== 1) return false
  return Object.values(delta).every(amount => typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0)
}

export interface PaintHistoryPage {
  readonly items: readonly PaintTransaction[]
  readonly nextBefore?: number
}

export function decodePaintHistory(value: unknown): PaintHistoryPage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (!Array.isArray(v.items) || v.items.length > 25) return null
  const items: PaintTransaction[] = []
  for (const raw of v.items) {
    const item = decodePaintTransaction(raw)
    if (!item || (items.length && item.sequence >= (items.at(-1)?.sequence ?? 0))) return null
    items.push(item)
  }
  if (v.nextBefore !== undefined && (!integerInRange(v.nextBefore, 2) || v.nextBefore !== items.at(-1)?.sequence)) return null
  return { items, ...(typeof v.nextBefore === 'number' ? { nextBefore: v.nextBefore } : {}) }
}
