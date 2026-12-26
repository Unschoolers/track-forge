import { isShopUtcInstant, MAX_SHOP_PRICE, type ShopDiscount, type ShopListing, type ShopWindow } from '@/domain/progression/shopOffers'
import { shopDisplayName as listingName } from '@/ui/components/shopPreview'
import { createUiSurface, element } from '@/ui/dom'

export { listingName }

export function datetime(value?: number): HTMLInputElement {
  const input = element('input', 'tf-menu-input')
  input.type = 'datetime-local'
  input.step = 'any'
  if (value !== undefined) input.value = new Date(value).toISOString().slice(0, -1)
  return input
}

export function utcLabel(value: number): string {
  return new Date(value).toISOString().replace('T', ' ').replace('.000Z', 'Z')
}

export function labeledInput(label: string, input: HTMLElement): HTMLLabelElement {
  const field = element('label', 'shop-studio-field')
  field.append(element('span', '', label), input)
  return field
}

export function amountInput(value: number | undefined, max: number): HTMLInputElement {
  const input = element('input', 'tf-menu-input')
  input.type = 'number'
  input.inputMode = 'numeric'
  input.min = '1'
  input.max = String(max)
  input.step = '1'
  if (value !== undefined) input.value = String(value)
  return input
}

function checkbox(value: boolean): HTMLInputElement {
  const input = element('input')
  input.type = 'checkbox'
  input.checked = value
  return input
}

function dateInputs(prefix: string, current?: ShopWindow) {
  const starts = datetime(current?.startsAt)
  const ends = datetime(current?.endsAt)
  const labels = [labeledInput(`${prefix} starts (UTC)`, starts), labeledInput(`${prefix} ends (UTC)`, ends)]
  function read(): ShopWindow | undefined {
    if (!starts.value && !ends.value) return undefined
    return { startsAt: starts.valueAsNumber, endsAt: ends.valueAsNumber }
  }
  return { labels, read }
}

function discountEditor(current?: ShopDiscount) {
  const window = dateInputs('Sale', current)
  const price = amountInput(current?.price, MAX_SHOP_PRICE)
  function read(): ShopDiscount | undefined {
    const dates = window.read()
    if (!dates && !price.value) return undefined
    return { startsAt: Number.NaN, endsAt: Number.NaN, ...dates, price: price.valueAsNumber }
  }
  return { labels: [labeledInput('Sale price (coins)', price), ...window.labels], read }
}

export function priceIssue(name: string): string {
  return `${name} · Enter a whole base price from 1 to ${MAX_SHOP_PRICE.toLocaleString('en-US')} coins.`
}

export function createListingEditor(initial: ShopListing) {
  const section = createUiSurface('section', 'shop-studio-listing', 'dense')
  section.hidden = true
  section.setAttribute('aria-label', listingName(initial))
  const price = amountInput(initial.price, MAX_SHOP_PRICE)
  let controls: ReturnType<typeof listingControls> | undefined

  function show() {
    controls ??= listingControls(initial, section, price)
    section.hidden = false
    return controls
  }

  function read(): ShopListing {
    return controls ? controls.read() : { ...initial, price: price.valueAsNumber }
  }

  return { key: initial, element: section, price, read, show }
}

function listingControls(initial: ShopListing, elementGroup: HTMLElement, price: HTMLInputElement) {
  const name = listingName(initial)
  const published = checkbox(initial.published)
  const featured = checkbox(initial.featured === true)
  const optional = element('details', 'shop-studio-dates')
  const window = dateInputs('Listing', initial.window)
  const discount = discountEditor(initial.discount)
  const dates = element('div', 'shop-studio-windows')
  dates.append(...window.labels, ...discount.labels)
  const summary = element('summary', '', 'Schedule and sale')
  optional.append(summary, dates)
  optional.open = Boolean(initial.window || initial.discount)
  const flags = element('div', 'shop-studio-flags')
  flags.append(labeledInput('Published', published), labeledInput('Featured', featured))
  elementGroup.append(labeledInput('Base price (coins)', price), flags, optional)

  function read(): ShopListing {
    const listingWindow = window.read()
    const sale = discount.read()
    return {
      car: initial.car, item: initial.item, published: published.checked, price: price.valueAsNumber,
      ...(featured.checked ? { featured: true } : {}),
      ...(listingWindow ? { window: listingWindow } : {}),
      ...(sale ? { discount: sale } : {}),
    }
  }
  function reveal(issue: HTMLElement) {
    if (!price.value || !price.validity.valid) {
      issue.textContent = priceIssue(name)
      elementGroup.prepend(issue)
      price.focus()
      return
    }
    optional.open = true
    const sale = discount.read()
    issue.textContent = sale && (!sale.price || sale.price >= price.valueAsNumber)
      ? `${name} · A sale needs a price below the base price of ${price.value} coins.`
      : `${name} · Enter both UTC dates in order for each window. A sale needs a price below the base price.`
    dates.before(issue)
    summary.focus()
  }
  return { read, reveal }
}

export function previewInstant(input: HTMLInputElement): number | undefined {
  const now = input.value ? input.valueAsNumber : Date.now()
  return isShopUtcInstant(now) ? now : undefined
}
