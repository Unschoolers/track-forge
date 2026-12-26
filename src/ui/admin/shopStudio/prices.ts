import { CAR_SPECS } from '@/domain/config'
import { SHOP_PREVIEW_ITEMS, type ShopItemId } from '@/domain/progression/shopCatalog'
import { MAX_SHOP_PRICE } from '@/domain/progression/shopOffers'
import { SHOP_ITEM_DETAILS } from '@/ui/components/shopPreview'
import { button, createUiSurface, element } from '@/ui/dom'
import { adminIcon } from '../adminIcons'
import { amountInput, type createListingEditor, listingName, priceIssue } from './schedule'
import '@/styles/shop-samples.css'

type Listing = ReturnType<typeof createListingEditor>
type Select = (listing: Listing | undefined) => void

function priceHeading() {
  const heading = element('div', 'shop-studio-heading')
  const unit = element('span', 'shop-studio-unit')
  const coin = element('img')
  coin.src = new URL('../../../assets/shop-coin.svg', import.meta.url).href
  coin.alt = ''
  unit.append(coin, 'All colors')
  heading.append(element('h2', '', 'Base prices'), unit)
  return heading
}

function colorChoice(listing: Listing, select: Select) {
  const { car, item } = listing.key
  const spec = CAR_SPECS[car]
  const choice = button('', `shop-studio-${item}-${car}`, () => select(listing), 'tf-menu-action shop-studio-color')
  const dot = element('span', 'shop-studio-dot')
  dot.style.backgroundColor = spec.color
  const name = element('span', '', spec.name)
  name.prepend(dot)
  const amount = element('strong')
  choice.setAttribute('aria-label', listingName(listing.key))
  choice.append(name, amount)
  return {
    element: choice,
    update(selected: Listing | undefined) {
      choice.setAttribute('aria-pressed', String(listing === selected))
      amount.textContent = listing.price.value || '—'
      choice.setAttribute('aria-description', `${amount.textContent} coins`)
    },
  }
}

function priceRow(item: ShopItemId, listings: Listing[], select: Select) {
  const row = element('div', 'shop-studio-row')
  const label = SHOP_ITEM_DETAILS[item].label
  let selected: Listing | undefined
  const toggle = button(label, `shop-studio-${item}`, () => select(selected ? undefined : listings[0]), 'tf-menu-action shop-studio-item')
  toggle.setAttribute('aria-label', `${label} by color`)
  toggle.setAttribute('aria-controls', 'shop-studio-color-editor')
  const sample = element('span', 'shop-studio-sample-icon')
  sample.dataset.cosmetic = item
  sample.setAttribute('aria-hidden', 'true')
  toggle.prepend(sample)
  toggle.append(adminIcon('next'))
  const price = amountInput(undefined, MAX_SHOP_PRICE)
  price.setAttribute('aria-label', `${label} for all colors`)
  price.setAttribute('aria-description', 'Base price in coins. Replaces all color prices for this item.')
  const colors = element('div', 'shop-studio-colors')
  const choices = listings.map(listing => colorChoice(listing, select))
  colors.append(...choices.map(choice => choice.element))
  row.append(toggle, price, colors)

  function syncPrices() {
    const first = listings[0]?.price.value
    const mixed = listings.some(listing => listing.price.value !== first)
    price.placeholder = mixed ? 'Mixed' : ''
    price.required = !mixed
    const value = mixed ? '' : first ?? ''
    if (price.value !== value) price.value = value
    colors.hidden = !mixed && !selected
    if (!colors.hidden) for (const choice of choices) choice.update(selected)
  }

  function expand(listing?: Listing) {
    selected = listing
    toggle.setAttribute('aria-expanded', String(Boolean(selected)))
    syncPrices()
  }
  for (const listing of listings) listing.price.addEventListener('input', syncPrices)
  price.addEventListener('input', () => {
    for (const listing of listings) listing.price.value = price.value
    syncPrices()
  })
  expand()
  return { element: row, item, expand, price }
}

export function createPriceList(listings: Listing[], preview: HTMLElement, onSelect: () => void) {
  const panel = createUiSurface('section', 'shop-studio-prices')
  panel.setAttribute('aria-label', 'Base prices')
  const hint = element('p', 'admin-muted', 'Tap an item to edit one color or schedule a sale.')
  const details = element('div', 'shop-studio-details')
  details.id = 'shop-studio-color-editor'
  details.hidden = true
  details.append(preview, ...listings.map(listing => listing.element))
  const rows = SHOP_PREVIEW_ITEMS.flatMap(item => {
    const variants = listings.filter(listing => listing.key.item === item)
    return variants.length ? [priceRow(item, variants, select)] : []
  })
  panel.append(priceHeading(), hint, ...rows.map(row => row.element), details)
  panel.hidden = !rows.length
  let selected: Listing | undefined

  function select(listing: Listing | undefined) {
    if (selected) selected.element.hidden = true
    const previous = rows.find(row => row.item === selected?.key.item)
    const active = rows.find(row => row.item === listing?.key.item)
    if (previous !== active) previous?.expand()
    selected = listing
    details.hidden = !listing
    if (active && listing) {
      const controls = listing.show()
      active.expand(listing)
      if (previous !== active) active.element.after(details)
      onSelect()
      return controls
    }
  }

  function revealInvalid(listing: Listing, issue: HTMLElement) {
    const row = rows.find(row => row.item === listing.key.item)
    if (row && !row.price.validity.valid) {
      issue.textContent = priceIssue(`${SHOP_ITEM_DETAILS[row.item].label} · All colors`)
      row.element.after(issue)
      row.price.focus()
    } else {
      select(listing)?.reveal(issue)
    }
    issue.scrollIntoView?.({ block: 'center' })
  }

  return { panel, revealInvalid, select, current: () => selected }
}
