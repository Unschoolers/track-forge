// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { createPaintInventory } from '@/domain/progression/carPaint'
import { SHOP_PREVIEW_ITEMS } from '@/domain/progression/shopCatalog'
import { renderReport } from '@/ui/admin/analyticsCharts'
import { decodeReport } from '@/ui/admin/analyticsData'

const now = Date.parse('2026-12-18T12:00:00Z')
const colors = createPaintInventory()
const purchases = Object.fromEntries(CAR_IDS.map(car => [car, Object.fromEntries(SHOP_PREVIEW_ITEMS.map(item => [item, 0]))]))
const shop = {
  coverage: 'recorded-shop-operations', coinsEarned: 5, coinsSpent: 20, coinsGifted: null, outstandingCoins: null,
  sales: 0, fundedPurchases: 0, purchaseCount: 0, debitReceipts: 0, receiptCans: colors, debitedCans: colors, purchases,
}
const economy = {
  report: 'economy', trend: [{ date: '2026-12-18', count: 0 }], caughtUpAt: now, granted: colors, spent: 0,
  sources: { 'quest-reward': 0, 'inbox-gift': 0, 'driver-level-reward': 0, 'live-event-reward': 0 },
  convertedIn: 0, convertedOut: 0,
}

it('renders covered current stock separately from the selected date range and labels an overflow percentile', () => {
  const stock = { startedAt: now - 60_000, completedAt: now, coveredAccounts: 4, unreadableAccounts: 1,
    medianEligibleCans: { cans: 3.5, atLeast: false }, p90EligibleCans: { cans: 1025, atLeast: true },
    distribution: [{ from: 0, through: 9, accounts: 3 }, { from: 1025, through: null, accounts: 1 }] }
  const data = decodeReport({ ...economy, shop: { ...shop, stock, outstandingCoins: 80 } }, 'economy', 1)
  const content = renderReport(data).textContent
  expect(content).toContain('80Outstanding coins')
  expect(content).toContain('3.5Median sellable SR cans')
  expect(content).toContain('1025+90th percentile sellable SR cans')
  expect(content).toContain('4 of 5 account snapshots included.')
  expect(content).toContain('Current stock is independent of the report dates.')
})

it('keeps receipt reporting available while a current stock snapshot is warming up', () => {
  const data = decodeReport({ ...economy, shop }, 'economy', 1)
  const content = renderReport(data).textContent
  expect(content).toContain('Current Shop stock is waiting for the first complete sync.')
  expect(content).toContain('Coins spent on purchases')
})
