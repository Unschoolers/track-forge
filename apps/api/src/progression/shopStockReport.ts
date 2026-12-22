import type { Container } from '@azure/cosmos'
import { decodePaintGarage, decodePaintInventory } from '../../../../src/domain/progression/carPaint.js'
import { newQuestLedger } from '../../../../src/domain/progression/quests.js'
import { eligibleSales } from '../../../../src/domain/progression/shopEconomy.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

import { hoursFromFirstSrSale } from './shopPurchaseTiming.js'

const PARTITION = 'shop-stock-v1'
const STATE_ID = 'stock'
const PAGE_SIZE = 128
const PAGES_PER_TICK = 5
const EXACT_STOCK_LIMIT = 1024
const OVERFLOW = EXACT_STOCK_LIMIT + 1
const GROUP_ENDS = [0, 9, 49, 99, 249, 499, EXACT_STOCK_LIMIT, OVERFLOW]
const EMPTY_LEDGER = newQuestLedger(0)

interface TimingTotals {
  accounts: number
  meanHours: number
}

interface StockTotals {
  outstandingCoins: number
  coveredAccounts: number
  unreadableAccounts: number
  histogram: number[]
  timing?: TimingTotals
}

interface Sweep {
  startedAt: number
  token?: string
  totals: StockTotals
}

interface StockRank {
  readonly cans: number
  readonly atLeast: boolean
}

export interface ShopStockSummary {
  readonly outstandingCoins: number | null
  readonly startedAt: number
  readonly completedAt: number
  readonly coveredAccounts: number
  readonly unreadableAccounts: number
  readonly medianEligibleCans: StockRank | null
  readonly p90EligibleCans: StockRank | null
  readonly purchaseTiming?: { readonly accounts: number; readonly meanHours: number | null }
  readonly distribution: readonly { from: number; through: number | null; accounts: number }[]
}

interface Checkpoint {
  id: typeof STATE_ID
  projection: typeof PARTITION
  pending?: Sweep
  latest: ShopStockSummary | null
  _etag: string
}

function emptySweep(startedAt: number): Sweep {
  return { startedAt, totals: { outstandingCoins: 0, coveredAccounts: 0, unreadableAccounts: 0,
    histogram: Array<number>(OVERFLOW + 1).fill(0), timing: { accounts: 0, meanHours: 0 } } }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function sum(left: number, right: number): number {
  const result = left + right
  if (!count(result)) throw new Error('Invalid Shop stock aggregate.')
  return result
}

function readAccount(value: unknown) {
  if (!object(value) || !count(value.revision) || value.revision < 1 || typeof value.hasWallet !== 'boolean') return null
  const coins = value.hasWallet ? value.coins : 0
  const inventory = decodePaintInventory(value.inventory)
  const paintGarage = value.garage === undefined ? undefined : decodePaintGarage(value.garage)
  if (!count(coins) || !inventory || paintGarage === null) return null
  const ledger = { ...EMPTY_LEDGER, inventory, paintGarage }
  let eligible = 0
  for (const { count } of eligibleSales(ledger)) eligible = Math.min(OVERFLOW, eligible + count)
  return { coins, eligible, hoursToPurchase: hoursFromFirstSrSale(value.shopTiming) }
}

function addPage(totals: StockTotals, resources: readonly unknown[]): StockTotals {
  const timing = { accounts: 0, meanHours: 0, ...totals.timing }
  const next = { ...totals, histogram: [...totals.histogram], timing }
  for (const resource of resources) {
    const account = readAccount(resource)
    if (!account) {
      next.unreadableAccounts = sum(next.unreadableAccounts, 1)
      continue
    }
    next.coveredAccounts = sum(next.coveredAccounts, 1)
    next.outstandingCoins = sum(next.outstandingCoins, account.coins)
    next.histogram[account.eligible] = sum(next.histogram[account.eligible] ?? 0, 1)
    if (account.hoursToPurchase !== undefined) {
      timing.accounts = sum(timing.accounts, 1)
      timing.meanHours += (account.hoursToPurchase - timing.meanHours) / timing.accounts
    }
  }
  return next
}

function atRank(histogram: readonly number[], rank: number): number {
  let remaining = rank
  for (const [cans, accounts] of histogram.entries()) {
    remaining -= accounts
    if (remaining <= 0) return cans
  }
  throw new Error('Shop stock rank outside reporting coverage.')
}

function stockRanks({ coveredAccounts, histogram }: StockTotals) {
  if (!coveredAccounts) return { medianEligibleCans: null, p90EligibleCans: null }
  const middleLow = atRank(histogram, Math.ceil(coveredAccounts / 2))
  const middleHigh = atRank(histogram, Math.floor(coveredAccounts / 2) + 1)
  const p90 = atRank(histogram, Math.ceil(coveredAccounts * .9))
  return {
    medianEligibleCans: { cans: (middleLow + middleHigh) / 2, atLeast: middleHigh === OVERFLOW },
    p90EligibleCans: { cans: p90, atLeast: p90 === OVERFLOW },
  }
}

function groupStocks(histogram: readonly number[]): ShopStockSummary['distribution'] {
  let from = 0
  return GROUP_ENDS.map(end => {
    const group = { from, through: end === OVERFLOW ? null : end,
      accounts: histogram.slice(from, end + 1).reduce(sum, 0) }
    from = end + 1
    return group
  })
}

function finishSweep({ startedAt, totals }: Sweep, completedAt: number): ShopStockSummary {
  const { coveredAccounts, unreadableAccounts, outstandingCoins, timing } = totals
  return {
    startedAt, completedAt, coveredAccounts, unreadableAccounts,
    outstandingCoins: coveredAccounts || !unreadableAccounts ? outstandingCoins : null,
    ...stockRanks(totals), distribution: groupStocks(totals.histogram),
    purchaseTiming: { accounts: timing?.accounts ?? 0, meanHours: timing?.accounts ? timing.meanHours : null },
  }
}

async function readCheckpoint(store: Container): Promise<Checkpoint | undefined> {
  try {
    const { resource } = await withCosmosRetry(() => store.item(STATE_ID, PARTITION).read<Checkpoint>())
    if (resource && (resource.id !== STATE_ID || resource.projection !== PARTITION || !resource._etag))
      throw new Error('Invalid Shop stock checkpoint.')
    return resource
  } catch (error) {
    if (isNotFoundError(error)) return undefined
    throw error
  }
}

async function readPage(players: Container, token?: string) {
  const iterator = players.items.query<unknown>({
    query: `SELECT c.revision, c.ledger.inventory AS inventory, c.ledger.paintGarage AS garage,
             IS_DEFINED(c.shop) AS hasWallet, c.shop.coins AS coins, c.shopTiming
            FROM c WHERE c.id = @id AND c.schemaVersion = 1
             AND NOT IS_DEFINED(c.accountDeletionRequestedAt)
             AND NOT IS_DEFINED(c.testRunId) AND (NOT IS_DEFINED(c.isTest) OR c.isTest = false)
            ORDER BY c.userId`,
    parameters: [{ name: '@id', value: 'progress' }],
  }, { maxItemCount: PAGE_SIZE, ...(token ? { continuationToken: token } : {}) })
  const page = await withCosmosRetry(() => iterator.fetchNext())
  if (page.continuationToken && page.continuationToken === token)
    throw new Error('Shop stock continuation did not advance.')
  return page
}

async function saveCheckpoint(store: Container, current: Checkpoint | undefined, latest: ShopStockSummary | null, pending?: Sweep) {
  const document = { id: STATE_ID, projection: PARTITION, latest, ...(pending ? { pending } : {}) }
  try {
    if (current) await withCosmosRetry(() => store.item(STATE_ID, PARTITION).replace(document, {
      accessCondition: { type: 'IfMatch', condition: current._etag },
    }))
    else await withCosmosRetry(() => store.items.create(document))
    return true
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

/** Sweep only projected current accounts in bounded pages. A fresh sweep reconciles
 * newer revisions, recreations and hard deletions without retaining account identities. */
export async function projectShopStock(players: Container, store: Container, clock = Date.now): Promise<void> {
  for (let page = 0; page < PAGES_PER_TICK; page++) {
    const current = await readCheckpoint(store)
    const pendingSweep = current?.pending
    const sweep = pendingSweep?.totals.timing ? pendingSweep : emptySweep(clock())
    const { resources, continuationToken } = await readPage(players, sweep.token)
    const totals = addPage(sweep.totals, resources)
    const pending = continuationToken ? { startedAt: sweep.startedAt, token: continuationToken, totals } : undefined
    const latest = pending ? current?.latest ?? null : finishSweep({ startedAt: sweep.startedAt, totals }, clock())
    if (!await saveCheckpoint(store, current, latest, pending) || !pending) return
  }
}

/** Point read only. A failed or partial sweep never replaces the last complete aggregate. */
export async function readShopStock(store: Container): Promise<ShopStockSummary | null> {
  return (await readCheckpoint(store))?.latest ?? null
}
