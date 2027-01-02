import { readTuningAnalytics } from './tuningAnalytics.js'
import { readSeasonAnalytics } from './seasonAnalytics.js'
import { readDrivingAnalytics } from './drivingAnalytics.js'
import type { Container } from '@azure/cosmos'
import { readCupAnalytics } from './cupAnalyticsReport.js'
import { paintTotal, PAINT_IDS } from '../../../../src/domain/progression/carPaint.js'
import { CAR_IDS } from '../../../../src/domain/carId.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { ECONOMY_PARTITION } from '../progression/economyFeed.js'
import { ACTIVITY_PARTITION } from '../progression/activityFeed.js'
import { emptyEconomyDaily, type EconomyDaily } from '../progression/economyDaily.js'
import { readShopStock, type ShopStockSummary } from '../progression/shopStockReport.js'
import { summarizeShopCampaigns } from '../progression/shopCampaigns.js'
import { emptyShopEconomyDaily, mergeShopEconomyDaily, type ShopEconomyDaily } from '../progression/shopEconomyDaily.js'
import { emptyActivityDaily } from '../progression/activityDaily.js'

type Activity = ReturnType<typeof emptyActivityDaily>
type Row<T> = { id: string; totals: T }
const DAY = 86_400_000
const WINDOWS = ['1', '7', '30']

function reportRange(params: URLSearchParams, now: number) {
  const end = params.get('end') ?? ''
  const days = params.get('days') ?? ''
  const time = Date.parse(end)
  if (!WINDOWS.includes(days) || !Number.isFinite(time) || time < 0 || time > now ||
      new Date(time).toISOString().split('T')[0] !== end) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid analytics window.')
  }
  const dates = Array.from({ length: Number(days) }, (_, i) =>
    new Date(time - i * DAY).toISOString().split('T')[0]).reverse()
  return { dates, end, start: dates[0] }
}

async function readDays<T>(store: Container, partitionKey: string, range: ReturnType<typeof reportRange>) {
  const { resource } = await withCosmosRetry(() => store.item('checkpoint', partitionKey).read<{ caughtUpAt?: number }>())
  const iterator = store.items.query<Row<T>>({
    query: 'SELECT c.id, c.totals FROM c WHERE c.id >= @start AND c.id <= @end',
    parameters: [{ name: '@start', value: range.start }, { name: '@end', value: range.end }],
  }, { partitionKey })
  const rows = new Map<string, T>()
  while (iterator.hasMoreResults()) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    for (const row of page.resources) rows.set(row.id, row.totals)
  }
  return { rows, caughtUpAt: resource?.caughtUpAt ?? null }
}

function economySummary(rows: Map<string, EconomyDaily>, stock: ShopStockSummary | null) {
  const granted = emptyEconomyDaily().granted
  const sources = { 'quest-reward': 0, 'inbox-gift': 0, 'driver-level-reward': 0, 'live-event-reward': 0 }
  const shop: ShopEconomyDaily = emptyShopEconomyDaily()
  let spent = 0
  let convertedIn = 0
  let convertedOut = 0
  for (const day of rows.values()) {
    for (const id of PAINT_IDS) granted[id] += day.granted[id]
    for (const source of Object.keys(sources) as (keyof typeof sources)[]) sources[source] += paintTotal(day.grantedBySource[source])
    spent += paintTotal(day.spent)
    convertedIn += paintTotal(day.conversions.granted)
    convertedOut += paintTotal(day.conversions.spent)
    if (day.shop) mergeShopEconomyDaily(shop, day.shop)
  }
  return { granted, sources, spent, convertedIn, convertedOut,
    shop: { ...shop, coverage: 'recorded-shop-operations' as const,
      campaigns: summarizeShopCampaigns(shop.campaigns, shop.purchaseCount, shop.coinsSpent),
      outstandingCoins: stock?.outstandingCoins ?? null, stock } }
}

function activitySummary(rows: Map<string, Activity>) {
  const totals = emptyActivityDaily()
  for (const day of rows.values()) {
    for (const id of CAR_IDS) totals.byCar[id] += day.byCar[id]
    for (const key of ['finishes', 'builds', 'legacy', 'winOnly', 'unknownCar'] as const) totals[key] += day[key]
  }
  return totals
}

export async function analyticsReport(store: Container, params: URLSearchParams, now: number) {
  const report = params.get('report')
  if (report === 'season') return readSeasonAnalytics(store)
  if (report === 'cup') return readCupAnalytics(store)
  if (report === 'tuning') return readTuningAnalytics(store)
  if (report === 'driving') return readDrivingAnalytics(store)
  const range = reportRange(params, now)
  if (report === 'economy') {
    const [{ rows, caughtUpAt }, stock] = await Promise.all([
      readDays<EconomyDaily>(store, ECONOMY_PARTITION, range), readShopStock(store),
    ])
    return { report, caughtUpAt, ...economySummary(rows, stock), trend: range.dates.map(date => {
      const row = rows.get(date)
      return { date, count: row ? paintTotal(row.granted) : 0 }
    }) }
  }
  if (report !== 'activity') throw new HttpError(HTTP_STATUS.badRequest, 'Unknown report.')
  const { rows, caughtUpAt } = await readDays<Activity>(store, ACTIVITY_PARTITION, range)
  return { report, caughtUpAt, ...activitySummary(rows),
    trend: range.dates.map(date => ({ date, count: rows.get(date)?.finishes ?? 0 })) }
}
