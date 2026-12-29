import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { analyticsReport } from '../../src/admin/analyticsReport.js'
import { emptyEconomyDaily, shopEconomyTotals, type EconomyDaily } from '../../src/progression/economyDaily.js'
import { emptyActivityDaily } from '../../src/progression/activityDaily.js'

const now = Date.parse('2026-12-18T10:00:00Z')
const query = (report: string) => new URLSearchParams({ report, end: '2026-12-18', days: '7' })
function fixture(...rows: unknown[]) {
  const item = vi.fn((id: string) => ({ read: async (): Promise<{ resource?: unknown }> => ({
    resource: id === 'stock' ? undefined : { caughtUpAt: now, token: 'private' },
  }) }))
  const pages = [...rows]
  const read = vi.fn(() => ({ hasMoreResults: () => pages.length > 0, fetchNext: async () => ({ resources: [pages.shift()] }) }))
  return { store: { item, items: { query: read } } as unknown as Container, item, read }
}

it('reads only the requested partition, sums uneven pages and fills silent days', async () => {
  const first = emptyEconomyDaily()
  first.granted.rose = first.grantedBySource['quest-reward'].rose = 1
  const last = emptyEconomyDaily()
  last.granted.red = last.grantedBySource['inbox-gift'].red = 9
  last.conversions.granted.red = 2
  last.spent.cyan = 5
  const { store, read } = fixture({ id: '2026-12-18', totals: last }, { id: '2026-12-12', totals: first })
  const result = await analyticsReport(store, query('economy'), now)
  expect(read).toHaveBeenCalledWith(expect.objectContaining({
    query: 'SELECT c.id, c.totals FROM c WHERE c.id >= @start AND c.id <= @end', parameters: [
    { name: '@start', value: '2026-12-12' }, { name: '@end', value: '2026-12-18' },
  ] }), { partitionKey: 'economy-daily-v1' })
  expect(result).toMatchObject({ spent: 5, granted: { rose: 1, red: 9 }, convertedIn: 2, sources: { 'inbox-gift': 9 } })
  expect(result.trend.map(row => row.count)).toEqual([1, 0, 0, 0, 0, 0, 9])
  expect(JSON.stringify(result)).not.toContain('private')
})

it('keeps legacy and win-only receipts out of the gameplay trend', async () => {
  const totals = emptyActivityDaily()
  totals.byCar.green = totals.finishes = 3
  totals.legacy = 8
  totals.winOnly = 4
  const { store, item } = fixture({ id: '2026-12-18', totals })
  const result = await analyticsReport(store, query('activity'), now)
  expect(item).toHaveBeenCalledWith('checkpoint', 'activity-daily-v2')
  expect(result.trend.at(-1)?.count).toBe(3)
  expect(result).toMatchObject({ byCar: { green: 3 }, legacy: 8, winOnly: 4 })
})

it('rejects invalid dates, unsupported windows and arbitrary projection names before reading', async () => {
  const { store, item } = fixture()
  for (const [key, value] of [['end', '2026-12-19'], ['end', '2026-02-30'], ['days', '365'], ['report', 'checkpoint']]) {
    const params = query('economy')
    params.set(key, value)
    await expect(analyticsReport(store, params, now)).rejects.toMatchObject({ status: 400 })
  }
  expect(item).not.toHaveBeenCalled()
})

it('serves Cup analytics with a single aggregate read and omits storage fields', async () => {
  const { store, item, read } = fixture()
  const resource = { report: 'cup', caughtUpAt: now, current: null, previous: null, returningPlayers: null, limited: true, privateField: 'internal' }
  item.mockReturnValueOnce({ read: async () => ({ resource: { ...resource, token: 'private' } }) })
  const result = await analyticsReport(store, new URLSearchParams({ report: 'cup' }), now)
  expect(item).toHaveBeenCalledWith('latest', 'cup-analytics-v1')
  expect(read).not.toHaveBeenCalled()
  expect(result).toEqual({ report: 'cup', caughtUpAt: now, current: null, previous: null, returningPlayers: null, limited: true })
})

it('reports recorded Shop receipts alongside legacy paint days without implying gift or balance coverage', async () => {
  const older = emptyEconomyDaily()
  older.granted.rose = older.grantedBySource['quest-reward'].rose = 5
  const latest: EconomyDaily = emptyEconomyDaily()
  const shop = shopEconomyTotals(latest)
  shop.coinsEarned = 50
  shop.coinsGifted = 35
  shop.coinsSpent = 200
  shop.fundedPurchases = shop.purchaseCount = shop.debitReceipts = 1
  shop.purchases.blue.metallic = 1
  shop.receiptCans.gold = shop.debitedCans.gold = 10
  const { store } = fixture({ id: '2026-12-12', totals: older }, { id: '2026-12-18', totals: latest })
  const result = await analyticsReport(store, query('economy'), now)
  expect(result).toMatchObject({
    granted: { rose: 5 }, spent: 0,
    shop: {
      coinsEarned: 50, coinsSpent: 200, coinsGifted: 35, outstandingCoins: null, coverage: 'recorded-shop-operations',
      debitedCans: { gold: 10 }, purchases: { blue: { metallic: 1 } },
    },
  })
})

it('reports the materialized current stock separately from the receipt date window', async () => {
  const stock = { startedAt: now - 60_000, completedAt: now, coveredAccounts: 6, unreadableAccounts: 1,
    outstandingCoins: 55, medianEligibleCans: { cans: 10, atLeast: false }, p90EligibleCans: { cans: 1025, atLeast: true },
    distribution: [{ from: 0, through: null, accounts: 6 }] }
  const { store, item, read } = fixture()
  item.mockImplementation(id => ({ read: async () => ({ resource: id === 'stock' ? {
    id: 'stock', projection: 'shop-stock-v1', _etag: 'etag', latest: stock, pending: { token: 'private' },
  } : { caughtUpAt: now } }) }))
  const result = await analyticsReport(store, query('economy'), now)
  expect(item).toHaveBeenCalledWith('stock', 'shop-stock-v1')
  expect(read).toHaveBeenCalledOnce()
  expect(result).toMatchObject({ shop: { outstandingCoins: 55, stock } })
  expect(JSON.stringify(result)).not.toContain('private')
})
