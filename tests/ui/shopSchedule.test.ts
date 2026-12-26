// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { createShopWorkspace } from '@/ui/admin/shopStudio/workspace'

vi.mock('@/ui/admin/shopStudio/artwork', () => ({
  createShopStudioArtwork: () => ({ element: document.createElement('div'), show: vi.fn(), dispose: vi.fn() }),
}))

const day = '2027-01-02'
const startsAt = Date.parse(`${day}T10:00Z`)
const endsAt = Date.parse(`${day}T12:00Z`)

it('previews scheduled, discounted, expired and closed terms without a production mutation', async () => {
  const listings = DEFAULT_SHOP_CONFIG.listings.map((listing, index) => index === 0 ? {
    ...listing, featured: true, window: { startsAt, endsAt },
    discount: { price: 150, startsAt, endsAt: Date.parse(`${day}T11:00Z`) },
  } : listing)
  const request = vi.fn().mockResolvedValue({ config: { ...DEFAULT_SHOP_CONFIG, listings }, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  workspace.element.querySelector<HTMLButtonElement>('button[aria-label="Metallic by color"]')?.click()
  const time = [...workspace.element.querySelectorAll('label')]
    .find(label => label.querySelector('span')?.textContent === 'Preview time (UTC)')?.querySelector('input')
  if (!time) throw new Error('Missing preview clock.')
  const preview = workspace.element.querySelector('.shop-studio-preview-terms')

  for (const [hour, expected] of [
    ['09:59', 'Scheduled for'],
    ['10:00', 'On sale · 150 coins (base 200) · Featured'],
    ['11:00', 'Available · 200 coins · Featured'],
    ['12:00', 'Listing ended'],
  ]) {
    time.value = `${day}T${hour}`
    time.dispatchEvent(new Event('input', { bubbles: true }))
    expect(preview?.textContent).toContain(expected)
  }
  expect(request).toHaveBeenCalledExactlyOnceWith()
  expect(workspace.element.querySelector<HTMLButtonElement>('[data-action="shop-studio-publish"]')?.disabled).toBe(true)
})
