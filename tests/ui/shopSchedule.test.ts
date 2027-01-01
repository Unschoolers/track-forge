// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { createShopWorkspace } from '@/ui/admin/shopStudio/workspace'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/ui/admin/shopStudio/artwork', () => ({
  createShopStudioArtwork: () => ({ element: document.createElement('div'), show: vi.fn(), dispose: vi.fn() }),
}))

const day = '2027-01-02'
const startsAt = Date.parse(`${day}T10:00Z`)
const endsAt = Date.parse(`${day}T12:00Z`)

function input(root: HTMLElement, label: string) {
  const field = [...root.querySelectorAll('label')].find(node => node.querySelector('span')?.textContent === label)
  return requireFixture(field?.querySelector('input'))
}

function edit(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

it('previews scheduled, discounted, expired and closed terms without a production mutation', async () => {
  const listings = DEFAULT_SHOP_CONFIG.listings.map(listing => listing.car === 'blue' && listing.item === 'metallic' ? {
    ...listing, featured: true, window: { startsAt, endsAt },
    discount: { price: 150, startsAt, endsAt: Date.parse(`${day}T11:00Z`) },
  } : listing)
  const request = vi.fn().mockResolvedValue({ config: { ...DEFAULT_SHOP_CONFIG, rate: 6, listings }, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  const terms = requireFixture(workspace.element.querySelector<HTMLElement>('[aria-label="Draft terms"]'))
  expect(requireFixture(terms.querySelector<HTMLInputElement>('[aria-label="Metallic for all colors"]')).value).toBe('200')
  requireFixture(terms.querySelector<HTMLButtonElement>('button[aria-label="Metallic by color"]')).click()
  const listing = requireFixture(terms.querySelector<HTMLElement>('.shop-studio-listing[aria-label="Blue · Metallic"]'))
  expect(listing.hidden).toBe(false)
  const time = input(terms, 'Preview time (UTC)')
  const preview = requireFixture(terms.querySelector('.shop-studio-preview-terms'))
  const publish = requireFixture(workspace.element.querySelector<HTMLButtonElement>('[data-action="shop-studio-publish"]'))

  for (const [hour, expected] of [
    ['09:59', 'Scheduled for'],
    ['10:00', 'On sale · 150 coins (base 200) · Featured'],
    ['11:00', 'Available · 200 coins · Featured'],
    ['12:00', 'Listing ended'],
  ]) {
    edit(time, `${day}T${hour}`)
    expect(preview.textContent).toContain(expected)
  }
  expect(publish.disabled).toBe(true)
  const rate = input(terms, 'Coins per eligible SR can')
  expect(rate.value).toBe('6')
  edit(time, `${day}T10:15`)
  edit(rate, '7')
  expect(rate.value).toBe('7')
  expect(input(listing, 'Sale price (coins)').value).toBe('150')
  expect(preview.textContent).toBe('On sale · 150 coins (base 200) · Featured')
  expect(publish.disabled).toBe(false)
  edit(time, `${day}T12:00`)
  expect(preview.textContent).toBe('Listing ended')
  expect(request).toHaveBeenCalledExactlyOnceWith()
})
