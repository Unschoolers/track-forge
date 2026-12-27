import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { cansRequired, eligibleSales, quotePurchase, quoteSale, type CanLine, type QuoteResult } from '@/domain/progression/shopEconomy'
import { resolveOffer } from '@/domain/progression/shopOffers'
import type { ShopKey } from '@/domain/progression/shopCatalog'
import { createPaintQuantity } from '@/ui/components/paintQuantity'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { ShopStorefrontModel, ShopStorefrontRequest } from './shopStorefrontModel'

export interface ShopCheckoutDraft {
  readonly key?: ShopKey
  lines?: readonly CanLine[] | undefined
}

export interface ShopReview {
  readonly request: Exclude<ShopStorefrontRequest, { kind: 'equip' }>
  readonly balance: number
  readonly credited: number
}

type CheckoutQuote = { readonly ok: true; readonly review: ShopReview } | Extract<QuoteResult, { ok: false }>

export function shopNow(model: ShopStorefrontModel): number { return model.now ?? Date.now() }

export function quoteCheckout(model: ShopStorefrontModel, { key, lines }: ShopCheckoutDraft): CheckoutQuote {
  const { ledger, wallet, config, revision } = model
  const terms = { expectedRevision: revision, rate: config.rate, offerRevision: config.revision }
  const offer = key ? resolveOffer(config, key, shopNow(model)) : null
  if (key && !offer) return { ok: false, reason: 'This offer is unavailable.' }
  const result = offer ? quotePurchase({ ledger, wallet, offer, ...(lines ? { lines } : {}) })
    : quoteSale({ ledger, wallet, rate: config.rate, lines: lines ?? [] })
  if (!result.ok) return result
  const common = { ...terms, lines: result.lines.map(line => ({ ...line })) }
  const request = key && offer ? { ...common, kind: 'purchase' as const, price: offer.price, key: { ...key } }
    : { ...common, kind: 'sale' as const }
  return { ok: true, review: { request, balance: result.balance, credited: result.credited } }
}

export function sameShopReview(left: ShopReview, right: ShopReview): boolean {
  return left.balance === right.balance && left.credited === right.credited &&
    JSON.stringify(left.request) === JSON.stringify(right.request)
}

export function createShopCheckout(model: ShopStorefrontModel, draft: ShopCheckoutDraft, review: (next: ShopReview) => void): HTMLElement {
  const section = createUiSurface('section', 'shop-checkout')
  const isPurchase = Boolean(draft.key)
  section.setAttribute('aria-label', isPurchase ? 'Checkout quantities' : 'Super Rare can exchange')
  section.append(element('h3', 'shop-title', isPurchase ? 'Checkout' : 'Sell spare Super Rare cans'))
  const needed = requiredQuantity(model, draft.key)
  const stacks = eligibleSales(model.ledger)
  section.append(element('p', 'shop-note', quantityInstructions(isPurchase, needed, stacks.length, model.config.rate)))
  const buttons = createMenuAction('Review', 'shop-review', () => {
    const current = quoteCheckout(model, draft)
    if (current.ok && !model.unavailable) review(current.review)
  }, 'primary')
  const status = element('p', 'shop-note')
  status.setAttribute('role', 'status')
  const quantities = element('div', 'shop-quantity-rows')
  if (needed === undefined || needed > 0) appendQuantities({ quantities, status, review: buttons }, model, draft, stacks, needed)
  else {
    if (draft.key && resolveOffer(model.config, draft.key, shopNow(model))) draft.lines = []
    updateQuoteSummary(model, draft, status, buttons)
  }
  section.append(quantities, status, buttons)
  return section
}

function requiredQuantity(model: ShopStorefrontModel, key: ShopKey | undefined): number | undefined {
  if (!key) return undefined
  const offer = resolveOffer(model.config, key, shopNow(model))
  return offer ? cansRequired(model.wallet.coins, offer.price, offer.rate) : 0
}

function quantityInstructions(purchase: boolean, needed: number | undefined, eligible: number, rate: number): string {
  if (!eligible && needed !== 0) return 'Unlock a Super Rare color to sell its spare cans.'
  if (!purchase) return `${rate} coins per eligible can. Choose the quantities to sell.`
  if (needed) return `Choose exactly ${needed} ${needed === 1 ? 'can' : 'cans'} to cover the shortfall. Each adds ${rate} coins.`
  return 'Your coin balance covers this purchase.'
}

function appendQuantities(view: { quantities: HTMLElement; status: HTMLElement; review: HTMLButtonElement },
  model: ShopStorefrontModel, draft: ShopCheckoutDraft, stacks: readonly CanLine[], needed: number | undefined,
): void {
  const initial = quoteCheckout(model, draft)
  const source = draft.lines ?? (initial.ok ? initial.review.request.lines : [])
  const quantities = new Map(source.map(line => [line.color, line.count]))
  const change = (color: PaintColor, count: number) => {
    quantities.set(color, count)
    draft.lines = stacks.flatMap(({ color }) => {
      const amount = quantities.get(color) ?? 0
      return amount > 0 ? [{ color, count: amount }] : []
    })
    updateQuoteSummary(model, draft, view.status, view.review)
  }
  for (const stack of stacks) view.quantities.append(quantityRow(stack, needed, quantities.get(stack.color) ?? 0, change))
  updateQuoteSummary(model, draft, view.status, view.review)
}

function quantityRow({ color, count }: CanLine, needed: number | undefined, value: number, select: (color: PaintColor, value: number) => void): HTMLElement {
  const row = element('div', 'shop-quantity-row')
  const { label } = PAINT_COLORS[color]
  const title = element('div', 'shop-quantity-title')
  const selected = element('output', 'shop-quantity-value')
  selected.setAttribute('aria-label', `${label} cans selected`)
  title.append(createSprayCanIcon(color), element('strong', '', label), selected)
  const controls = createPaintQuantity({
    action: `shop-cans-${color}`, label: `${label} cans`, min: 0, max: Math.min(count, needed ?? count), value, stepLabel: 'one',
    maxLabel: `Max ${label} cans`,
    format: amount => `${amount} ${label} cans`,
    change: amount => {
      selected.textContent = `${amount} / ${count}`
      select(color, amount)
    },
  })
  row.append(title, controls)
  return row
}

function updateQuoteSummary(model: ShopStorefrontModel, draft: ShopCheckoutDraft, status: HTMLElement, review: HTMLButtonElement): void {
  const result = quoteCheckout(model, draft)
  const unavailable = model.loading ? undefined : model.unavailable
  status.textContent = unavailable ?? (result.ok
    ? `${result.review.credited} coins added · ${result.review.balance} coins remaining`
    : result.reason)
  review.disabled = !result.ok || Boolean(model.unavailable)
}
