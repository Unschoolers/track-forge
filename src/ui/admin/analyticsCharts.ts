import { PAINT_COLORS, type PaintColor } from '@/domain/progression/paintColors'
import { SHOP_PREVIEW_ITEMS } from '@/domain/progression/shopCatalog'
import { SHOP_ITEM_DETAILS } from '@/ui/components/shopPreview'
import { CAR_IDS } from '@/domain/carId'
import { createUiSurface, element } from '@/ui/dom'
import { adminMetric } from './adminComponents'
import { type ReportData, sourceLabels } from './analyticsData'
import { analyticsAverage, analyticsRate, HOURLY_REPORT_STALE_MS } from './analyticsInsights'

type Entry = { label: string; value: number; color?: string }
const carLabels = { red: 'Race car', green: 'Drift', blue: 'All-rounder', yellow: 'Pickup' }

function section(title: string) {
  const node = createUiSurface('section', 'admin-case data-card', 'dense')
  node.append(element('h2', '', title))
  return node
}

export function breakdown(title: string, entries: Entry[], order: 'share' | 'given' = 'share') {
  const card = section(title)
  card.append(distributionRows(entries, order))
  return card
}

export function distributionRows(entries: Entry[], order: 'share' | 'given' = 'given') {
  const card = element('div', 'data-distribution')
  const total = entries.reduce((sum, row) => sum + row.value, 0)
  if (!total) {
    card.append(element('p', 'admin-muted', 'No data for this period.'))
    return card
  }
  if (order === 'share') entries.sort((a, b) => b.value - a.value)
  for (const item of entries) card.append(chartRow(item, total, false))
  return card
}

// Comparison rows can overlap or have different denominators (e.g. each round).
export function comparisonChart(title: string, rows: (Entry & { total: number })[]) {
  const card = section(title)
  card.classList.add('data-comparison')
  for (const row of rows) card.append(chartRow(row, row.total, true))
  return card
}

function chartRow(item: Entry, total: number, showTotal: boolean) {
  const row = element('div', 'data-row')
  const track = element('span', 'data-track')
  const fill = element('span', 'data-fill')
  fill.style.width = total ? `${item.value / total * 100}%` : '0%'
  if (item.color) row.style.setProperty('--series', item.color)
  track.append(fill)
  const count = item.value.toLocaleString()
  const amount = !total ? 'No sample' : showTotal ? `${count} / ${total.toLocaleString()}` : count
  row.append(element('span', 'data-label', item.label), track, element('strong', '', amount),
    element('span', 'admin-muted', analyticsRate(item.value, total)))
  return row
}

function trendChart(data: ReportData) {
  const card = section(data.report === 'economy' ? 'Paint granted' : 'Reported finishes')
  const max = Math.max(1, ...data.trend.map(row => row.count))
  const chart = element('div', 'data-trend')
  const dates = element('div', 'data-dates admin-muted')
  const readout = element('output', 'data-inspect')
  const bars = data.trend.map(({ date, count }) => {
    const bar = element('span', 'data-column')
    bar.style.setProperty('--height', `${count / max * 100}%`)
    bar.title = `${date} · ${count}`
    return bar
  })
  const slider = element('input', 'data-slider')
  slider.type = 'range'
  slider.min = '0'
  slider.max = String(bars.length - 1)
  slider.value = slider.max
  slider.setAttribute('aria-label', 'Inspect daily totals')
  const inspect = () => {
    bars.forEach((bar, index) => { bar.classList.toggle('selected', index === slider.valueAsNumber) })
    readout.textContent = bars[slider.valueAsNumber]?.title ?? ""
    slider.setAttribute('aria-valuetext', readout.textContent)
  }
  slider.addEventListener('input', inspect)
  inspect()
  chart.append(...bars, slider)
  for (const day of [data.trend[0], data.trend.at(-1)]) dates.append(element('span', '', day?.date.slice(5)))
  card.append(readout, chart, dates)
  return card
}

function economy(data: Extract<ReportData, {report: 'economy'}>) {
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  const total = Object.values(data.granted).reduce((a, b) => a + b, 0)
  const converted = data.convertedIn - data.convertedOut
  const net = total - data.spent + converted
  metrics.append(adminMetric('Cans granted', total), adminMetric('Spent on skins', data.spent),
    adminMetric('Net conversions', converted),
    adminMetric('Net cans after skins and conversions', net))
  const colors = breakdown('Paint distribution', (Object.keys(PAINT_COLORS) as PaintColor[]).map(id =>
    ({ label: PAINT_COLORS[id].label, color: PAINT_COLORS[id].swatch, value: data.granted[id] })))
  const sources = breakdown('Grant sources', (Object.keys(sourceLabels) as (keyof typeof sourceLabels)[]).map(id => ({ label: sourceLabels[id], value: data.sources[id] })))
  sources.append(element('p', 'admin-muted', `Conversions excluded · ${data.convertedOut} cans traded for ${data.convertedIn}.`))
  return { metrics, primary: colors, secondary: sources }
}

type ShopReport = NonNullable<Extract<ReportData, { report: 'economy' }>['shop']>
type Stock = NonNullable<ShopReport['stock']>

function stockRankLabel(rank: Stock['medianEligibleCans']): string {
  return rank ? `${rank.cans}${rank.atLeast ? '+' : ''}` : '—'
}

function stockGroupLabel({ from, through }: Stock['distribution'][number]): string {
  if (through === null) return `${from}+`
  return from === through ? String(from) : `${from}–${through}`
}

function purchaseTimingNote(timing: NonNullable<Stock['purchaseTiming']>) {
  const cohort = `${timing.accounts} ${timing.accounts === 1 ? 'account' : 'accounts'} with tracked first sale and purchase`
  return element('p', 'admin-muted', `${cohort}. Checkout sales count as zero. The sample excludes earlier untracked history and purchases made before the first SR sale.`)
}

function shopStockReport(stock: Stock, outstandingCoins: number | null) {
  const sectionRoot = section('Current Shop stock')
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  metrics.append(adminMetric('Outstanding coins', outstandingCoins ?? '—'),
    adminMetric('Median sellable SR cans', stockRankLabel(stock.medianEligibleCans)),
    adminMetric('90th percentile sellable SR cans', stockRankLabel(stock.p90EligibleCans)))
  if (stock.purchaseTiming) {
    const hours = stock.purchaseTiming.meanHours
    const formatted = hours === null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(hours)
    metrics.append(adminMetric('Mean hours from first SR sale to first purchase', formatted))
  }
  const freshness = Date.now() - stock.startedAt > HOURLY_REPORT_STALE_MS
  const sampled = `${new Date(stock.startedAt).toLocaleString()} – ${new Date(stock.completedAt).toLocaleString()}`
  sectionRoot.append(metrics, element('p', freshness ? 'data-warning' : 'admin-muted',
    `${freshness ? 'Delayed · ' : ''}Snapshot window ${sampled}. Current stock is independent of the report dates.`),
  element('p', stock.unreadableAccounts ? 'data-warning' : 'admin-muted',
    `${stock.coveredAccounts} of ${stock.coveredAccounts + stock.unreadableAccounts} account snapshots included. Deleting accounts are excluded.`))
  if (stock.purchaseTiming) sectionRoot.append(purchaseTimingNote(stock.purchaseTiming))
  if (stock.coveredAccounts) {
    sectionRoot.append(breakdown('Accounts by sellable SR cans',
      stock.distribution.map(group => ({ label: stockGroupLabel(group), value: group.accounts })), 'given'))
  }
  return sectionRoot
}

const SHOP_STOCK_STALE_MS = 15 * 60_000

type Campaigns = NonNullable<ShopReport['campaigns']>
type CampaignPrice = NonNullable<Campaigns['earlier']>

function purchaseCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'purchase' : 'purchases'}`
}

function campaignRow(label: string, campaign: CampaignPrice) {
  const price = campaign.minPrice === campaign.maxPrice ? String(campaign.minPrice) : `${campaign.minPrice}–${campaign.maxPrice}`
  return element('li', '', `${label} · ${purchaseCountLabel(campaign.count)} · ${campaign.coins} gross coins · ${price} coins per item`)
}

function campaignReport(data: Campaigns): HTMLElement {
  const root = section('Purchases by Shop revision')
  const list = element('ul')
  for (const revision of data.revisions) list.append(campaignRow(`Revision ${revision.revision}`, revision))
  if (data.earlier) list.append(campaignRow('Earlier revisions', data.earlier))
  if (data.unclassified.count) {
    const { count, coins } = data.unclassified
    list.append(element('li', '', `Unclassified · ${purchaseCountLabel(count)} · ${coins} gross coins`))
  }
  root.append(list)
  return root
}

function shopEconomy(data: ShopReport) {
  const shop = section('Shop economy')
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  const debited = Object.values(data.debitedCans).reduce((sum, value) => sum + value, 0)
  metrics.append(adminMetric('Coins earned from sales', data.coinsEarned),
    adminMetric('Coins spent on purchases', data.coinsSpent),
    adminMetric('Super Rare cans debited', debited),
    adminMetric('Manual sales', data.sales),
    adminMetric('Purchases funded by cans', data.fundedPurchases))
  const comparisons = data.purchases.flatMap(({ car, items }) => SHOP_PREVIEW_ITEMS.map(item => ({
    label: `${carLabels[car]} · ${SHOP_ITEM_DETAILS[item].label}`, value: items[item],
  })))
  shop.append(metrics, distributionRows(comparisons))
  shop.append(element('p', 'admin-muted', 'Recorded Shop operations. Earlier receipts may be missing.'))
  if (data.coinsGifted === null) shop.append(element('p', 'admin-muted', 'Gifted coin totals are unavailable.'))
  else metrics.append(adminMetric('Coins claimed from gifts', data.coinsGifted))
  if (data.stock) shop.append(shopStockReport(data.stock, data.outstandingCoins))
  else shop.append(element('p', 'admin-muted', 'Current Shop stock is waiting for the first complete sync.'))
  if (data.campaigns && data.purchaseCount) shop.append(campaignReport(data.campaigns))
  if (Object.entries(data.receiptCans).some(([color, value]) => value !== data.debitedCans[color as PaintColor]))
    shop.append(element('p', 'data-warning', 'Recorded sales and paint debits differ in this window. Check projection freshness.'))
  return shop
}

function activity(data: Extract<ReportData, {report: 'activity'}>) {
  const metrics = createUiSurface('div', 'data-metrics', 'dense')
  const known = (value: number) => data.legacy && !value ? '—' : value
  const unavailable = data.legacy > 0 && !data.finishes
  const activeDays = data.trend.filter(day => day.count > 0).length
  metrics.append(adminMetric('Race finishes', known(data.finishes)), adminMetric('Track builds', known(data.builds)),
    adminMetric('Finishes per UTC day', unavailable ? '—' : analyticsAverage(data.finishes, data.trend.length)),
    adminMetric('Days with recorded finishes', unavailable ? '—' : `${activeDays} / ${data.trend.length}`))
  const entries: Entry[] = CAR_IDS.map(id => ({ label: carLabels[id], color: PAINT_COLORS[id].swatch, value: data.byCar[id] }))
  if (data.unknownCar) entries.push({ label: 'Unknown', value: data.unknownCar })
  const primary = unavailable ? section('Vehicle history unavailable') : breakdown('Vehicle share of finishes', entries)
  if (unavailable) primary.append(element('p', 'admin-muted', 'No race finishes could be identified for this period.'))
  const secondary = section('Activity coverage')
  secondary.append(element('p', 'admin-muted', 'Based on synced quest activity. Offline or unsent races may be missing.'),
    element('p', '', `${data.finishes + data.builds + data.winOnly} of ${data.finishes + data.builds + data.winOnly + data.legacy} reports classified.`))
  if (data.legacy) secondary.append(element('p', '', `${data.legacy} older reports remain unclassified. Totals may be incomplete.`))
  if (data.winOnly) secondary.append(element('p', '', `Excluded from finishes · ${data.winOnly} win-only reports.`))
  return { metrics, primary, secondary }
}

function hasRecordedEconomy(data: Extract<ReportData, { report: 'economy' }>): boolean {
  const { spent, convertedOut, shop, trend } = data
  return Boolean(spent || convertedOut || shop?.coinsEarned || shop?.coinsGifted || shop?.coinsSpent || shop?.debitReceipts || shop?.stock || trend.some(row => row.count))
}

export function renderReport(data: ReportData) {
  const root = createUiSurface('div', 'data-results', 'dense')
  const sync = data.caughtUpAt
  const stale = !sync || Date.now() - sync > HOURLY_REPORT_STALE_MS
  const note = sync ? `Last sync · ${new Date(sync).toLocaleString()}` : 'Waiting for the first sync. Totals may be incomplete.'
  root.append(element('p', stale ? 'data-warning' : 'admin-muted', stale && sync ? `Delayed · ${note}` : note))
  if (!sync && data.report === 'economy' && !hasRecordedEconomy(data)) return root
  const { metrics, primary, secondary } = data.report === 'economy' ? economy(data) : activity(data)
  const grid = createUiSurface('div', 'data-grid', 'dense')
  const side = createUiSurface('div', 'data-side', 'dense')
  if (data.trend.length > 1 && data.trend.some(row => row.count)) {
    side.append(trendChart(data), secondary)
    grid.append(side, primary)
  } else grid.append(primary, secondary)
  root.append(metrics, grid)
  if (data.report === 'economy' && data.shop) root.append(shopEconomy(data.shop))
  return root
}
