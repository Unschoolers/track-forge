import { isPlayerId } from '@/domain/progression/playerIdentity'

type Row = Record<string, unknown>
function record(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(): never {
  throw new Error('Incomplete payment report. Refresh to retry.')
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
}

function label(value: unknown) {
  return typeof value === 'string' && value ? value : invalid()
}

function rows<T>(input: unknown, read: (row: Row) => T): T[] {
  if (!Array.isArray(input)) return invalid()
  return input.map((row: unknown) => record(row) ? read(row) : invalid())
}

function provider(value: unknown) {
  if (value === 'play') return 'Google Play'
  if (value === 'stripe') return 'Stripe'
  return invalid()
}

function sale(row: Row) {
  const currency = row.currency === null ? null : label(row.currency)
  if (currency && !/^[A-Z]{3}$/.test(currency)) return invalid()
  return { provider: provider(row.provider), product: label(row.productId), count: count(row.count),
    amount: count(row.amountMinor), currency }
}

function day(row: Row) {
  return { date: label(row.date), coins: count(row.coins), earned: count(row.earned), spent: count(row.spent),
    passes: count(row.passes), sales: rows(row.sales, sale) }
}

function season(row: Row) {
  const buyers = count(row.buyers)
  const enrolled = count(row.enrolled)
  if (buyers > enrolled) return invalid()
  return { id: label(row.seasonId), buyers, enrolled }
}

function orderFields(value: Row) {
  const reference = label(value.reference)
  if (!/^order:(stripe|play):[a-f0-9]{64}$/.test(reference)) return invalid()
  return { reference, provider: provider(value.provider), status: label(value.status),
    failure: value.failure ? label(value.failure) : '', product: value.productId ? label(value.productId) : 'Product unconfirmed',
    attempts: count(value.attempts), updated: count(value.updatedAt), overdue: value.overdue === true,
    credited: value.credited === true, retryable: value.retryable === true }
}

export function readOrder(value: unknown) {
  if (!record(value) || !isPlayerId(value.userId)) return invalid()
  return { ...orderFields(value), userId: value.userId }
}

export function readPlayerOrderHistory(value: unknown) {
  if (!record(value) || typeof value.more !== 'boolean') return invalid()
  return { orders: rows(value.orders, orderFields), more: value.more }
}

export function readQueue(value: unknown) {
  if (!record(value) || typeof value.more !== 'boolean') return invalid()
  return { orders: rows(value.orders, readOrder), more: value.more }
}

function timestamp(value: unknown) {
  return value === null ? null : count(value)
}

export function readPaymentReport(value: unknown) {
  if (!record(value) || !record(value.conversion) || typeof value.enabled !== 'boolean') return invalid()
  if (value.mode !== 'test' && value.mode !== 'live') return invalid()
  return { ...readQueue(value), mode: value.mode, enabled: value.enabled, trend: rows(value.trend, day),
    billingAt: timestamp(value.billingAt), economyAt: timestamp(value.economyAt),
    asOf: timestamp(value.conversion.asOf), seasons: rows(value.conversion.seasons, season) }
}
export type PaymentReport = ReturnType<typeof readPaymentReport>
export type OrderRow = ReturnType<typeof readOrder>
