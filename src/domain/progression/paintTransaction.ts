import { PAINT_IDS, isPaintColor, type PaintColor, type PaintInventory } from './carPaint.js'

export type PaintTransactionType = 'opening-balance' | 'quest-reward' | 'paint-purchase' | 'inbox-gift'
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
  readonly legacyImported?: boolean
}

export function paintDelta(before: PaintInventory, after: PaintInventory): PaintTransaction['delta'] {
  return Object.fromEntries(PAINT_IDS.flatMap(color => {
    const amount = after[color] - before[color]
    return amount ? [[color, amount]] : []
  }))
}

function validEarnedAt(earnedAt: unknown, type: unknown, timestamp: number): boolean {
  return earnedAt === undefined || (type === 'quest-reward' && typeof earnedAt === 'number' &&
    Number.isSafeInteger(earnedAt) && earnedAt >= 0 && earnedAt <= timestamp)
}

function decodePaintDelta(raw: unknown, type: PaintTransaction['type']): PaintTransaction['delta'] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const delta: Partial<Record<PaintColor, number>> = {}
  for (const [color, amount] of Object.entries(raw)) {
    if (!isPaintColor(color) || typeof amount !== 'number' || !Number.isSafeInteger(amount) || !amount ||
        (type === 'paint-purchase' ? amount > 0 : amount < 0)) return null
    delta[color] = amount
  }
  if (type !== 'opening-balance' && !Object.keys(delta).length) return null
  return delta
}

export function decodePaintTransaction(value: unknown): PaintTransaction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (v.kind !== 'paint-transaction' || v.schemaVersion !== 1 || v.economyVersion !== 1 ||
      typeof v.id !== 'string' || !v.id.startsWith('paint:') ||
      typeof v.sequence !== 'number' || !Number.isSafeInteger(v.sequence) || v.sequence < 1 ||
      typeof v.timestamp !== 'number' || !Number.isSafeInteger(v.timestamp) || v.timestamp < 0 || v.timestamp > 8_640_000_000_000_000 ||
      !validEarnedAt(v.earnedAt, v.type, v.timestamp) ||
      typeof v.sourceId !== 'string' || !v.sourceId ||
      (v.type !== 'opening-balance' && v.type !== 'quest-reward' && v.type !== 'paint-purchase' && v.type !== 'inbox-gift')) return null
  const delta = decodePaintDelta(v.delta, v.type)
  if (!delta) return null
  return { id: v.id, kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1, sequence: v.sequence,
    timestamp: v.timestamp, ...(typeof v.earnedAt === 'number' ? { earnedAt: v.earnedAt } : {}), type: v.type, sourceId: v.sourceId, delta, ...(v.legacyImported === true ? { legacyImported: true } : {}) }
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
  if (v.nextBefore !== undefined && (typeof v.nextBefore !== 'number' || !Number.isSafeInteger(v.nextBefore) ||
      v.nextBefore < 2 || v.nextBefore !== items.at(-1)?.sequence)) return null
  return { items, ...(typeof v.nextBefore === 'number' ? { nextBefore: v.nextBefore } : {}) }
}
