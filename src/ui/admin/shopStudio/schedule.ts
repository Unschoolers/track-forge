import { isShopUtcInstant, MAX_SHOP_PRICE, type ShopDiscount, type ShopListing, type ShopWindow } from '@/domain/progression/shopOffers'
import type { ShopKey } from '@/domain/progression/shopCatalog'
import { createUiSurface, element } from '@/ui/dom'

import { SHOP_ITEM_DETAILS } from '@/ui/components/shopPreview'

export function listingName({ car, item }: ShopKey): string {
  return `${car[0]?.toUpperCase()}${car.slice(1)} · ${SHOP_ITEM_DETAILS[item].label}`
}

export function datetime(value?: number): HTMLInputElement {
  const input = element('input', 'tf-menu-input')
  input.type = 'datetime-local'
  input.step = '0.001'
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

export function createListingEditor(initial: ShopListing) {
  const elementGroup = createUiSurface('section', 'shop-studio-listing', 'dense')
  const title = listingName(initial)
  elementGroup.setAttribute('aria-label', title)
  const price = amountInput(initial.price, MAX_SHOP_PRICE)
  const published = checkbox(initial.published)
  const featured = checkbox(initial.featured === true)
  const optional = element('details', 'shop-studio-dates')
  const window = dateInputs('Listing', initial.window)
  const discount = discountEditor(initial.discount)
  optional.append(element('summary', '', 'Schedule and sale'), ...window.labels, ...discount.labels)
  optional.open = Boolean(initial.window || initial.discount)
  elementGroup.append(element('h3', '', title), labeledInput('Base price (coins)', price),
    labeledInput('Published', published), labeledInput('Featured', featured), optional)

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
  return { element: elementGroup, read }
}

export function previewInstant(input: HTMLInputElement): number | undefined {
  const now = input.value ? input.valueAsNumber : Date.now()
  return isShopUtcInstant(now) ? now : undefined
}
