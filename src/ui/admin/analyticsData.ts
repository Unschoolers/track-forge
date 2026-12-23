import { CAR_IDS } from '@/domain/carId'
import { SHOP_PREVIEW_ITEMS } from '@/domain/progression/shopCatalog'
import { PAINT_COLORS } from '@/domain/progression/paintColors'

export const sourceLabels = {
  'quest-reward': 'Quests', 'inbox-gift': 'Gifts', 'driver-level-reward': 'Driver levels', 'live-event-reward': 'Live events',
}
export type Report = 'economy' | 'activity'
const error = 'Invalid analytics response.'
export function analyticsObject(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(error)
  return value as Record<string, unknown>
}
export function analyticsCount(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(error)
  return value
}
function counts<K extends string>(value: unknown, keys: readonly K[]) {
  const data = analyticsObject(value)
  return Object.fromEntries(keys.map(key => [key, analyticsCount(data[key])])) as Record<K, number>
}

const COLORS = Object.keys(PAINT_COLORS) as (keyof typeof PAINT_COLORS)[]

function purchaseCounts(raw: unknown) {
  const items = analyticsObject(raw)
  if (Object.keys(items).length === 2 && 'metallic' in items && 'neon' in items) {
    return counts({ ...items, chrome: 0, pearlescent: 0, streaks: 0, smoke: 0, lightTrails: 0 }, SHOP_PREVIEW_ITEMS)
  }
  if (Object.keys(items).length === SHOP_PREVIEW_ITEMS.length - 1 && !Object.hasOwn(items, 'lightTrails'))
    return counts({ ...items, lightTrails: 0 }, SHOP_PREVIEW_ITEMS)
  return counts(items, SHOP_PREVIEW_ITEMS)
}

function stockRank(raw: unknown) {
  if (raw === null) return null
  const { cans, atLeast } = analyticsObject(raw)
  if (typeof cans !== 'number' || cans < 0 || !Number.isSafeInteger(cans * 2) || typeof atLeast !== 'boolean') throw new Error(error)
  return { cans, atLeast }
}

function stockGroup(raw: unknown) {
  const { from, through, accounts } = analyticsObject(raw)
  const group = { from: analyticsCount(from), through: through === null ? null : analyticsCount(through), accounts: analyticsCount(accounts) }
  if (group.through !== null && group.from > group.through) throw new Error(error)
  return group
}

function decodePurchaseTiming(raw: unknown) {
  if (raw === undefined) return null
  const { accounts: rawAccounts, meanHours } = analyticsObject(raw)
  const accounts = analyticsCount(rawAccounts)
  if (meanHours === null && accounts === 0) return { accounts, meanHours }
  if (!accounts || typeof meanHours !== 'number' || !Number.isFinite(meanHours) || meanHours < 0) throw new Error(error)
  return { accounts, meanHours }
}

function decodeStock(raw: unknown) {
  if (raw === undefined || raw === null) return null
  const data = analyticsObject(raw)
  const startedAt = analyticsCount(data.startedAt)
  const completedAt = analyticsCount(data.completedAt)
  const coveredAccounts = analyticsCount(data.coveredAccounts)
  const unreadableAccounts = analyticsCount(data.unreadableAccounts)
  if (completedAt < startedAt || !Array.isArray(data.distribution) || data.distribution.length > 12) throw new Error(error)
  const distribution = data.distribution.map(stockGroup)
  if (distribution.reduce((sum, bucket) => sum + bucket.accounts, 0) !== coveredAccounts) throw new Error(error)
  return { startedAt, completedAt, coveredAccounts, unreadableAccounts, distribution,
    purchaseTiming: decodePurchaseTiming(data.purchaseTiming),
    medianEligibleCans: stockRank(data.medianEligibleCans), p90EligibleCans: stockRank(data.p90EligibleCans) }
}

function campaignPurchases(raw: unknown) {
  const row = analyticsObject(raw)
  const count = analyticsCount(row.count)
  const coins = analyticsCount(row.coins)
  const minPrice = analyticsCount(row.minPrice)
  const maxPrice = analyticsCount(row.maxPrice)
  if (!count || !minPrice || minPrice > maxPrice) throw new Error(error)
  return { count, coins, minPrice, maxPrice }
}

function decodeCampaigns(raw: unknown) {
  if (raw === undefined) return null
  const data = analyticsObject(raw)
  if (!Array.isArray(data.revisions) || data.revisions.length > 16) throw new Error(error)
  const unclassified = analyticsObject(data.unclassified)
  return {
    revisions: data.revisions.map(value => {
      const row = analyticsObject(value)
      return { ...campaignPurchases(row), revision: analyticsCount(row.revision) }
    }),
    earlier: data.earlier === null ? null : campaignPurchases(data.earlier),
    unclassified: { count: analyticsCount(unclassified.count), coins: analyticsCount(unclassified.coins) },
  }
}

function decodeShopReport(raw: unknown) {
  const data = analyticsObject(raw)
  if (data.coverage !== 'recorded-shop-operations') throw new Error(error)
  const purchases = analyticsObject(data.purchases)
  return {
    coinsEarned: analyticsCount(data.coinsEarned), coinsSpent: analyticsCount(data.coinsSpent),
    coinsGifted: data.coinsGifted === null ? null : analyticsCount(data.coinsGifted),
    outstandingCoins: data.outstandingCoins === null ? null : analyticsCount(data.outstandingCoins),
    stock: decodeStock(data.stock), campaigns: decodeCampaigns(data.campaigns),
    sales: analyticsCount(data.sales), fundedPurchases: analyticsCount(data.fundedPurchases),
    purchaseCount: analyticsCount(data.purchaseCount), debitReceipts: analyticsCount(data.debitReceipts),
    receiptCans: counts(data.receiptCans, COLORS), debitedCans: counts(data.debitedCans, COLORS),
    purchases: CAR_IDS.map(car => ({ car, items: purchaseCounts(purchases[car]) })),
  }
}

export function decodeReport(value: unknown, report: Report, days: number) {
  const data = analyticsObject(value)
  if (data.report !== report || !Array.isArray(data.trend) || data.trend.length !== days) throw new Error(error)
  const trend = data.trend.map(item => {
    const row = analyticsObject(item)
    if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) throw new Error(error)
    return { date: row.date, count: analyticsCount(row.count) }
  })
  const caughtUpAt = data.caughtUpAt === null ? null : analyticsCount(data.caughtUpAt)
  if (report === 'activity') return { report, trend, caughtUpAt, byCar: counts(data.byCar, CAR_IDS),
    finishes: analyticsCount(data.finishes), builds: analyticsCount(data.builds), legacy: analyticsCount(data.legacy),
    winOnly: analyticsCount(data.winOnly), unknownCar: analyticsCount(data.unknownCar) }
  return { report, trend, caughtUpAt, granted: counts(data.granted, COLORS),
    sources: counts(data.sources, Object.keys(sourceLabels) as (keyof typeof sourceLabels)[]), spent: analyticsCount(data.spent),
    convertedIn: analyticsCount(data.convertedIn), convertedOut: analyticsCount(data.convertedOut),
    ...(data.shop === undefined ? {} : { shop: decodeShopReport(data.shop) }) }
}
export type ReportData = ReturnType<typeof decodeReport>
