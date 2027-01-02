import { button, createUiSurface, element } from '@/ui/dom'
import { adminMetric, adminStatus } from './adminComponents'
import { adminTime } from './adminTime'
import { readOrder, readPaymentReport, readPlayerOrderHistory, readQueue, type OrderRow, type PaymentReport } from './paymentData'
import { isPlayerId } from '@/domain/progression/playerIdentity'
import './payments.css'

export type PaymentAction = (body: Record<string, unknown>) => Promise<unknown>
type Sale = PaymentReport['trend'][number]['sales'][number]
type Controls = { current: () => boolean; send?: PaymentAction | undefined }
const REF_SUFFIX = 12
const DECIMAL_BASE = 10
const DEFAULT_DIGITS = 2

function section(title: string) {
  const card = createUiSurface('section', 'admin-case data-card payments-card', 'dense')
  card.append(element('h3', '', title))
  return card
}

function money(amount: number, currency: string) {
  const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'code' })
  const decimals = formatter.resolvedOptions().maximumFractionDigits ?? DEFAULT_DIGITS
  return formatter.format(amount / DECIMAL_BASE ** decimals)
}

function gross(sales: Sale[]) {
  const totals = new Map<string, number>()
  let unknown = 0
  for (const sale of sales) {
    if (sale.currency) totals.set(sale.currency, (totals.get(sale.currency) ?? 0) + sale.amount)
    else unknown += sale.count
  }
  const result = Array.from(totals, ([currency, amount]) => money(amount, currency))
  if (unknown) result.push(`${unknown} unpriced`)
  return result.join(' · ') || 'No purchases'
}

function revenue(report: PaymentReport) {
  const card = section('Gross sales by delivery day')
  const sales = report.trend.flatMap(day => day.sales)
  card.append(element('strong', '', gross(sales)), element('p', 'admin-muted', 'UTC · Before refunds, disputes and fees.'))
  for (const day of report.trend) {
    if (!day.sales.length) continue
    const details = element('details')
    details.append(element('summary', '', `${day.date} · ${gross(day.sales)}`))
    for (const sale of day.sales)
      details.append(element('p', '', `${sale.provider} · ${sale.product} × ${sale.count} · ${gross([sale])}`))
    card.append(details)
  }
  return card
}

function coinFlow(report: PaymentReport) {
  const card = section('Shop & Premium')
  const metrics = element('div', 'data-metrics')
  const sum = (field: 'coins' | 'spent' | 'earned' | 'passes') => report.trend.reduce((total, day) => total + day[field], 0)
  metrics.append(adminMetric('Coins purchased', sum('coins')), adminMetric('Passes sold', sum('passes')),
    adminMetric('Coins earned', sum('earned')), adminMetric('Coins spent', sum('spent')))
  card.append(metrics)
  if (report.seasons.length) card.append(element('h4', '', 'Premium · all enrolled players'))
  for (const season of report.seasons) {
    const rate = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(season.buyers / season.enrolled)
    card.append(element('p', '', `${rate} · ${season.buyers} of ${season.enrolled} · ${season.id}`))
  }
  if (report.asOf) card.append(adminTime(report.asOf))
  return card
}

type DisplayOrder = Omit<OrderRow, 'userId'> & { userId?: string }

function orderCard(order: DisplayOrder, controls: Controls) {
  const block = section(`${order.product} · ${order.provider}`)
  const status = order.overdue ? 'Delivery overdue' : order.status.replaceAll('-', ' ')
  const title = order.credited ? 'Credited' : 'No confirmed credit'
  const reference = order.reference.slice(-REF_SUFFIX).toUpperCase()
  block.append(adminStatus(status, order.overdue ? 'critical' : 'neutral'),
    element('p', '', [title, order.failure.replaceAll('-', ' ')].filter(Boolean).join(' · ')),
    element('p', 'admin-muted', [order.userId && `Player ${order.userId}`, `Ref ${reference}`, `Attempts ${order.attempts}`].filter(Boolean).join(' · ')), adminTime(order.updated))
  if (order.retryable && controls.send && order.userId)
    retryControl(block, { ...order, userId: order.userId }, controls.send, controls.current)
  return block
}

function retryControl(block: HTMLElement, order: OrderRow, send: PaymentAction, current: () => boolean) {
  const details = element('details')
  const note = element('p', '', 'Recheck this order with the store. No new charge will be created.')
  const confirm = button('Confirm retry', 'billing-retry', () => { void submit() }, 'tf-menu-action')
  async function submit() {
    if (!current() || confirm.disabled) return
    confirm.disabled = true
    try {
      const result = readOrder(await send({ action: 'retry', userId: order.userId, reference: order.reference }))
      if (current()) block.replaceWith(orderCard(result, { send, current }))
    } catch {
      if (current()) note.textContent = 'Could not confirm the retry. Refresh before trying again.'
    }
  }
  details.append(element('summary', '', 'Retry delivery'), note, confirm)
  block.append(details)
}

function lookupReference(input: string) {
  return /^#[a-fA-F0-9]{12}$/.test(input) ? input.slice(1) : undefined
}

function showOrders(list: HTMLElement, data: { more: boolean; orders: readonly DisplayOrder[] }, title: string, controls: Controls) {
  list.replaceChildren(element('p', 'admin-muted', title + (data.more ? ' · Latest 50 shown' : '')))
  if (!data.orders.length) list.append(element('p', '', 'No matching orders.'))
  for (const order of data.orders) list.append(orderCard(order, controls))
}

export function createPlayerOrderPanel(request: () => Promise<unknown>, current: () => boolean) {
  const root = section('Order history')
  const list = element('div', 'data-side')
  let started = false
  const refresh = button('Refresh orders', 'admin-player-orders-refresh', () => { void load() }, 'tf-menu-action')
  async function load() {
    if (!current() || refresh.disabled) return
    started = true
    refresh.disabled = true
    list.replaceChildren(element('p', 'admin-muted', 'Checking orders…'))
    try {
      const data = readPlayerOrderHistory(await request())
      if (current()) showOrders(list, data, 'Player orders', { current })
    } catch (error) {
      if (current()) list.replaceChildren(element('p', 'data-warning', error instanceof Error ? error.message : 'Orders unavailable.'))
    } finally {
      refresh.disabled = false
    }
  }
  root.append(refresh, list)
  return { root, open: () => { if (!started) void load() } }
}

function queue(report: PaymentReport, controls: Controls) {
  const root = section('Orders needing attention')
  const list = element('div', 'data-side')
  const input = element('input', 'admin-announcement-input')
  input.placeholder = 'Player ID or #reference'
  input.setAttribute('aria-label', 'Payment history by player ID or support reference')
  let version = 0
  function show(result: ReturnType<typeof readQueue>, title: string) {
    const serial = ++version
    const current = () => serial === version && controls.current()
    showOrders(list, result, title, { ...controls, current })
  }
  async function history() {
    const userId = input.value.trim()
    if (!controls.send || !controls.current()) return
    const serial = ++version
    const reference = lookupReference(userId)
    if (!reference && !isPlayerId(userId)) {
      list.replaceChildren(element('p', 'data-warning', 'Enter a player ID or # followed by the 12-character reference.'))
      return
    }
    list.replaceChildren(element('p', 'admin-muted', 'Checking orders…'))
    try {
      const body = reference ? { action: 'lookup', reference } : { action: 'history', userId }
      const result = readQueue(await controls.send(body))
      if (controls.current() && version === serial) show(result, reference ? 'Reference matches' : 'Player history · all dates')
    } catch {
      if (controls.current() && version === serial) list.replaceChildren(element('p', 'data-warning', 'History unavailable.'))
    }
  }
  const reset = () => { input.value = ''; show(report, 'Open orders · all dates') }
  if (controls.send) {
    const actions = element('div', 'data-metrics')
    actions.append(button('History', 'billing-history', () => { void history() }, 'tf-menu-action'),
      button('Open orders', 'billing-open', reset, 'tf-menu-action'))
    root.append(input, actions)
  }
  root.append(list)
  reset()
  return root
}

export function renderPayments(value: unknown, current: () => boolean, send?: PaymentAction) {
  const report = readPaymentReport(value)
  const panel = createUiSurface('section', 'data-results', 'dense')
  const title = report.mode === 'test' ? 'Payments · Sandbox' : 'Payments'
  panel.append(element('h2', '', title))
  if (!report.enabled) panel.append(element('p', 'admin-muted', 'No products configured. Checkout is off.'))
  if (report.billingAt && report.economyAt) {
    panel.append(element('span', 'admin-muted', 'Reports current through'), adminTime(Math.min(report.billingAt, report.economyAt)))
  } else if (report.enabled) panel.append(element('p', 'data-warning', 'Reports still syncing. Totals may be incomplete.'))
  const grid = element('div', 'data-grid')
  const totals = element('div', 'data-side')
  totals.append(revenue(report), coinFlow(report))
  grid.append(queue(report, { current, send }), totals)
  panel.append(grid)
  return panel
}
