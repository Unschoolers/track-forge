import type { Container } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { isSeasonId } from '../../../../src/domain/progression/seasonDefinition.js'
import { isShopUtcInstant } from '../../../../src/domain/progression/shopOffers.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { projectDaily } from '../progression/dailyFeed.js'
import type { EconomyDaily } from '../progression/economyDaily.js'
import { ECONOMY_PARTITION } from '../progression/economyFeed.js'
import { paidSeason } from './catalog.js'
import { OWNER_TEST_PRODUCT_ID } from './ownerTrial.js'

const PARTITION = 'billing-daily-v1'
const OWNER_TEST_PARTITION = 'billing-owner-test-daily-v1'
const ISO_DATE_LENGTH = 10
const DAY_MS = 86_400_000
const MAX_PAGES = 40
const PAGE_SIZE = 250
type Sale = { provider: 'stripe' | 'play'; productId: string; currency: string | null; amountMinor: number; count: number }
type Totals = { sales: Sale[]; coins: number; passes: number }
type SeasonSummary = { seasonId: string; enrolled: number; buyers: number }
type Conversion = { seasons: SeasonSummary[]; asOf: number | null }
const empty = (): Totals => ({ sales: [], coins: 0, passes: 0 })

function billingPartition(ownerTest: boolean) {
  return ownerTest ? OWNER_TEST_PARTITION : PARTITION
}

function sum(a: number, b: number) {
  if (!Number.isSafeInteger(a + b)) throw new Error('Billing total outside supported range.')
  return a + b
}

function money(row: Record<string, unknown>) {
  const { amountMinor, currency } = row
  if (currency === undefined && amountMinor === undefined) return { currency: null, amountMinor: 0 }
  if (typeof currency !== 'string' || !/^[a-zA-Z]{3}$/.test(currency) ||
      typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor) || amountMinor < 0)
    throw new Error('Invalid billing amount.')
  return { currency: currency.toUpperCase(), amountMinor }
}

function sale(row: Record<string, unknown>): Sale {
  const { provider, productId, id } = row
  if ((provider !== 'stripe' && provider !== 'play') || typeof productId !== 'string' || !productId ||
      typeof id !== 'string' || !id.startsWith(`billing:${provider}:`) || !/^billing:(stripe|play):[a-f0-9]{64}$/.test(id))
    throw new Error('Invalid billing sale.')
  return { provider, productId, ...money(row), count: 1 }
}

function addSale(totals: Totals, purchase: Sale, coins: number) {
  totals.coins = sum(totals.coins, coins)
  if (!coins) totals.passes++
  const existing = totals.sales.find(entry => entry.currency === purchase.currency &&
    entry.productId === purchase.productId && entry.provider === purchase.provider)
  if (!existing) totals.sales.push(purchase)
  else {
    existing.count++
    existing.amountMinor = sum(existing.amountMinor, purchase.amountMinor)
  }
}

function receiptChange(row: Record<string, unknown>, ownerTest: boolean) {
  if (row.kind !== 'billing-receipt' || (row.productId === OWNER_TEST_PRODUCT_ID) !== ownerTest) return null
  const { grantedAt, userId, seasonId, coins } = row
  if (row.schemaVersion !== 1 || !isPlayerId(userId) || !isShopUtcInstant(grantedAt))
    throw new Error('Invalid billing receipt.')
  if (seasonId === undefined ? !Number.isSafeInteger(coins) || typeof coins !== 'number' || coins <= 0
    : !isSeasonId(seasonId) || coins !== undefined) throw new Error('Invalid billing grant.')
  const purchase = sale(row)
  return { date: new Date(grantedAt).toISOString().slice(0, ISO_DATE_LENGTH), deduplicationId: String(row.id),
    apply: (totals: Totals) => addSale(totals, purchase, typeof coins === 'number' ? coins : 0) }
}

/** Immutable receipts enter separate daily totals for live sales and the owner trial. */
export function projectBilling(players: Container, store: Container, ownerTest = false) {
  return projectDaily<Totals>(players, store, {
    partition: billingPartition(ownerTest), name: 'BillingDaily', empty,
    maxPageSize: 40, resumableOverflow: true, change: row => receiptChange(row, ownerTest),
  })
}

type Enrollment = { userId: string; seasonId: string }
async function scan(players: Container, query: string, add: (item: Enrollment) => void) {
  const iterator = players.items.query<Enrollment>(query, { maxItemCount: PAGE_SIZE })
  for (let page = 0; page < MAX_PAGES && iterator.hasMoreResults(); page++) {
    const batch = await withCosmosRetry(() => iterator.fetchNext())
    for (const row of batch.resources) {
      if (isPlayerId(row.userId) && paidSeason(row.seasonId)) add(row)
    }
  }
  if (iterator.hasMoreResults()) throw new Error('Billing conversion scan incomplete. Previous snapshot retained.')
}

/** Rebuild mutable enrollment and intersect with receipt owners. No player IDs leave this calculation. */
export async function projectConversion(players: Container, store: Container, now: number) {
  const enrolled = new Map<string, Set<string>>()
  await scan(players, 'SELECT c.userId, p.season.id AS seasonId FROM c JOIN p IN c.seasonPasses ' +
    'WHERE c.id = "progress" AND NOT IS_DEFINED(c.accountDeletionRequestedAt)', ({ seasonId, userId }) => {
    const owners = enrolled.get(seasonId) ?? new Set<string>()
    enrolled.set(seasonId, owners.add(userId))
  })
  const seasons = Array.from(enrolled, ([seasonId, owners]) => ({ seasonId, enrolled: owners.size, buyers: 0 }))
  await scan(players, 'SELECT c.userId, c.seasonId FROM c WHERE c.kind = "billing-receipt" AND IS_DEFINED(c.seasonId)',
    ({ seasonId, userId }) => {
      const summary = seasons.find(item => item.seasonId === seasonId)
      if (summary && enrolled.get(seasonId)?.delete(userId)) summary.buyers++
    })
  await withCosmosRetry(() => store.items.upsert({ id: 'conversion', projection: PARTITION, seasons, asOf: now }))
}

async function readConversion(store: Container): Promise<Conversion> {
  try {
    const { resource } = await store.item('conversion', PARTITION).read<Conversion>()
    if (resource) return { seasons: resource.seasons, asOf: resource.asOf }
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
  return { seasons: [], asOf: null }
}

async function windowRows<T>(store: Container, partition: string, dates: string[]) {
  const query = { query: 'SELECT c.id, c.totals, c.caughtUpAt FROM c WHERE ARRAY_CONTAINS(@ids, c.id)',
    parameters: [{ name: '@ids', value: ['checkpoint', ...dates] }] }
  const { resources } = await withCosmosRetry(() => store.items.query<{ id: string; totals?: T; caughtUpAt?: number }>(
    query, { partitionKey: partition }).fetchAll())
  return new Map(resources.map(row => [row.id, row]))
}

export async function paymentReport(store: Container, end: number, days: number, ownerTest = false) {
  const dates = Array.from({ length: days }, (_, index) => new Date(end - index * DAY_MS).toISOString().slice(0, ISO_DATE_LENGTH))
  const [billing, economy, conversion] = await Promise.all([
    windowRows<Totals>(store, billingPartition(ownerTest), dates),
    ownerTest ? undefined : windowRows<EconomyDaily>(store, ECONOMY_PARTITION, dates),
    ownerTest ? { seasons: [], asOf: null } : readConversion(store),
  ])
  const trend = dates.map(date => {
    const shop = economy?.get(date)?.totals?.shop
    return { date, ...(billing.get(date)?.totals ?? empty()), earned: shop?.coinsEarned ?? 0, spent: shop?.coinsSpent ?? 0 }
  })
  const billingAt = billing.get('checkpoint')?.caughtUpAt ?? null
  // The owner trial omits production economy and conversion data entirely.
  return { trend, conversion, billingAt, economyAt: ownerTest ? billingAt : economy?.get('checkpoint')?.caughtUpAt ?? null }
}
