import { sameShopKey } from '@/domain/progression/shopCatalog'
import type { ShopConfig, ShopConfigAudit, ShopDiscount, ShopListing, ShopWindow } from '@/domain/progression/shopOffers'
import { createUiSurface, element } from '@/ui/dom'
import { listingName, utcLabel } from './schedule'

type ListingChange = { before: ShopListing; after: ShopListing }

export function listingChanges(before: ShopConfig, after: ShopConfig): ListingChange[] {
  const changes: ListingChange[] = []
  for (const next of after.listings) {
    const previous = before.listings.find(listing => sameShopKey(listing, next))
    if (previous && JSON.stringify(previous) !== JSON.stringify(next)) changes.push({ before: previous, after: next })
  }
  return changes
}

function describeWindow(window?: ShopWindow): string {
  return window ? `${utcLabel(window.startsAt)} to ${utcLabel(window.endsAt)}` : 'Any time'
}

function describeDiscount(discount?: ShopDiscount): string {
  return discount ? `${discount.price} coins from ${describeWindow(discount)}` : 'No sale'
}

function differences({ before, after }: ListingChange): string[] {
  return [
    ['Base price', `${before.price} coins`, `${after.price} coins`],
    ['Publication', before.published ? 'Published' : 'Unpublished', after.published ? 'Published' : 'Unpublished'],
    ['Placement', before.featured ? 'Featured' : 'Standard', after.featured ? 'Featured' : 'Standard'],
    ['Availability', describeWindow(before.window), describeWindow(after.window)],
    ['Sale', describeDiscount(before.discount), describeDiscount(after.discount)],
  ].flatMap(([label, previous, next]) => previous === next ? [] : [`${label} changed from ${previous} to ${next}.`])
}

export function listingImpact(before: ShopConfig, after: ShopConfig) {
  return listingChanges(before, after).map(change => `${listingName(change.after)} · ${differences(change).join(' ')}`)
}

function historyEntry(entry: ShopConfigAudit): HTMLElement {
  const { config, previous } = entry
  const item = element('li')
  const more = element('details')
  more.append(element('summary', '', `Revision ${config.revision} · ${utcLabel(entry.publishedAt)}`),
    element('p', 'admin-muted', `Owner Google ID ${entry.actor}`))
  const changes = element('ul')
  if (previous.rate !== config.rate)
    changes.append(element('li', '', `Exchange rate changed from ${previous.rate} to ${config.rate} coins per SR can.`))
  for (const change of listingChanges(previous, config))
    changes.append(element('li', '', `${listingName(change.after)}. ${differences(change).join(' ')}`))
  if (changes.childElementCount) more.append(changes)
  else more.append(element('p', 'admin-muted', 'Terms were republished without changes.'))
  item.append(more)
  return item
}

export function createHistory(entries: readonly ShopConfigAudit[]): HTMLElement {
  const history = createUiSurface('section', 'shop-studio-history', 'dense')
  history.append(element('h2', '', 'Publication history'))
  if (!entries.length) {
    history.append(element('p', 'admin-muted', 'No shop changes have been published.'))
    return history
  }
  const list = element('ol')
  list.append(...entries.map(historyEntry))
  history.append(list)
  return history
}
