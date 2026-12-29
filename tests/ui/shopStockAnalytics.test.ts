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

it('shows claimed coins even when the day has no paint grants or purchases', () => {
  const data = decodeReport({ ...economy, shop: { ...shop, coinsGifted: 75, coinsEarned: 0, coinsSpent: 0 } }, 'economy', 1)
  expect(renderReport(data).textContent).toContain('75Coins claimed from gifts')
})

it('renders covered current stock separately from the selected date range and labels an overflow percentile', () => {
  const stock = { startedAt: now - 60_000, completedAt: now, coveredAccounts: 4, unreadableAccounts: 1,
    medianEligibleCans: { cans: 3.5, atLeast: false }, p90EligibleCans: { cans: 1025, atLeast: true },
    purchaseTiming: { accounts: 2, meanHours: 3 },
    distribution: [{ from: 0, through: 9, accounts: 3 }, { from: 1025, through: null, accounts: 1 }] }
  const data = decodeReport({ ...economy, shop: { ...shop, stock, outstandingCoins: 80 } }, 'economy', 1)
  const content = renderReport(data).textContent
  expect(content).toContain('80Outstanding coins')
  expect(content).toContain('3.5Median sellable SR cans')
  expect(content).toContain('1025+90th percentile sellable SR cans')
  expect(content).toContain('4 of 5 account snapshots included.')
  expect(content).toContain('Current stock is independent of the report dates.')
  expect(content).toContain('3Mean hours from first SR sale to first purchase')
  expect(content).toContain('2 accounts with tracked first sale and purchase. Checkout sales count as zero.')
})

it('keeps receipt reporting available while a current stock snapshot is warming up', () => {
  const data = decodeReport({ ...economy, shop }, 'economy', 1)
  const content = renderReport(data).textContent
  expect(content).toContain('Current Shop stock is waiting for the first complete sync.')
  expect(content).toContain('Coins spent on purchases')
})

it('pads historic two- and six-item purchase reports while preserving recorded Light trails counts', () => {
  const legacyPair = { metallic: 1, neon: 2 }
  const preTrails = { ...legacyPair, chrome: 3, pearlescent: 4, streaks: 5, smoke: 6 }
  const purchaseHistory = Object.fromEntries(CAR_IDS.map(car => [car, car === 'blue' ? legacyPair : preTrails]))
  const data = decodeReport({ ...economy, shop: { ...shop, purchases: purchaseHistory } }, 'economy', 1)
  expect(data).toMatchObject({ shop: { purchases: expect.arrayContaining([
    { car: 'blue', items: { ...legacyPair, chrome: 0, pearlescent: 0, streaks: 0, smoke: 0, lightTrails: 0 } },
    { car: 'red', items: { ...preTrails, lightTrails: 0 } },
  ]) } })
  const latest = decodeReport({ ...economy, shop: { ...shop, purchases: { ...purchaseHistory, blue: { ...preTrails, lightTrails: 7 } } } }, 'economy', 1)
  expect(latest).toMatchObject({ shop: { purchases: expect.arrayContaining([{ car: 'blue', items: { ...preTrails, lightTrails: 7 } }]) } })
  expect(() => decodeReport({ ...economy, shop: { ...shop, purchases: { ...purchaseHistory, blue: { ...legacyPair, lightTrails: 7 } } } }, 'economy', 1)).toThrow('Invalid analytics response.')
})

it('labels actual campaign price ranges and keeps older receipt history visible', () => {
  const campaigns = { revisions: [{ revision: 6, count: 2, coins: 320, minPrice: 120, maxPrice: 200 }],
    earlier: null, unclassified: { count: 1, coins: 100 } }
  const data = decodeReport({ ...economy, shop: { ...shop, purchaseCount: 3, campaigns } }, 'economy', 1)
  const content = renderReport(data).textContent
  expect(content).toContain('Revision 6 · 2 purchases · 320 gross coins · 120–200 coins per item')
  expect(content).toContain('Unclassified · 1 purchase · 100 gross coins')
})

it.each([{ minutes: 60, delayed: false }, { minutes: 80, delayed: true }])(
  'shows hourly economy and stock freshness at $minutes minutes', ({ minutes, delayed }) => {
    const caughtUpAt = Date.now() - minutes * 60_000
    const stock = { startedAt: caughtUpAt, completedAt: caughtUpAt + 1000, coveredAccounts: 0, unreadableAccounts: 0,
      medianEligibleCans: null, p90EligibleCans: null, distribution: [] }
    const data = decodeReport({ ...economy, caughtUpAt, shop: { ...shop, stock } }, 'economy', 1)
    const panel = renderReport(data)
    expect(panel.firstElementChild?.classList.contains('data-warning')).toBe(delayed)
    const snapshot = Array.from(panel.querySelectorAll('p')).find(node => node.textContent?.includes('Snapshot window'))
    expect(snapshot?.classList.contains('data-warning')).toBe(delayed)
  },
)
