// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { createShopWorkspace, ShopConfigConflict } from '@/ui/admin/shopStudio/workspace'

const { show } = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock('@/ui/admin/shopStudio/artwork', () => ({
  createShopStudioArtwork: () => ({ element: document.createElement('div'), show, dispose: vi.fn() }),
}))

const live = { config: DEFAULT_SHOP_CONFIG, history: [] }
const published = { ...DEFAULT_SHOP_CONFIG, revision: DEFAULT_SHOP_CONFIG.revision + 1, rate: 6 }

function field(root: HTMLElement, label: string): HTMLInputElement {
  const input = [...root.querySelectorAll('label')].find(node => node.querySelector('span')?.textContent === label)?.querySelector('input')
  if (!input) throw new Error(`Missing field ${label}`)
  return input
}

function action(root: HTMLElement, name: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`[data-action="shop-studio-${name}"]`)
  if (!button) throw new Error(`Missing action ${name}`)
  return button
}

function editRate(root: HTMLElement) {
  const rate = field(root, 'Coins per eligible SR can')
  rate.value = '6'
  rate.dispatchEvent(new Event('input', { bubbles: true }))
  return rate
}

function listing(root: HTMLElement, name: string): HTMLElement {
  const card = root.querySelector<HTMLElement>(`.shop-studio-listing[aria-label="${name}"]`)
  if (!card) throw new Error(`Missing listing ${name}`)
  return card
}

function chooseListing(root: HTMLElement, name: string) {
  const select = root.querySelector<HTMLSelectElement>('select')
  if (!select) throw new Error('Missing listing selector')
  select.value = name
  select.dispatchEvent(new Event('input', { bubbles: true }))
  return select
}

afterEach(() => vi.restoreAllMocks())

it('confirms live publication and displays the actor and exchange-rate change', async () => {
  const request = vi.fn().mockResolvedValueOnce(live).mockResolvedValueOnce({
    config: published, history: [{ config: published, previous: DEFAULT_SHOP_CONFIG, actor: '1234', publishedAt: 100 }],
  })
  const workspace = createShopWorkspace(request, () => true)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  await workspace.refresh()
  editRate(workspace.element)
  action(workspace.element, 'publish').click()
  expect(request).toHaveBeenCalledOnce()
  action(workspace.element, 'publish').click()
  expect(request).toHaveBeenLastCalledWith({ expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: 6, listings: DEFAULT_SHOP_CONFIG.listings })
  await vi.waitFor(() => expect(workspace.element.textContent).toContain('Owner Google ID 1234'))
  expect(workspace.element.textContent).toContain('Exchange rate changed from 5 to 6 coins per SR can.')
  expect(confirm).toHaveBeenCalledTimes(2)
})

it('leaves conflicting edits visible and offers an explicit discard', async () => {
  const request = vi.fn().mockResolvedValueOnce(live).mockRejectedValueOnce(new ShopConfigConflict()).mockResolvedValueOnce({ ...live, config: published })
  const workspace = createShopWorkspace(request, () => true)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  await workspace.refresh()
  const rate = editRate(workspace.element)
  rate.value = '7'
  action(workspace.element, 'publish').click()
  await vi.waitFor(() => expect(workspace.element.textContent).toContain('Your draft is still here.'))
  expect(rate.value).toBe('7')
  expect(action(workspace.element, 'publish').disabled).toBe(true)
  action(workspace.element, 'discard').click()
  await vi.waitFor(() => expect(field(workspace.element, 'Coins per eligible SR can').value).toBe('6'))
})

it('does not load owner shop data after session invalidation', async () => {
  const request = vi.fn()
  const workspace = createShopWorkspace(request, () => false)
  await workspace.refresh()
  expect(request).not.toHaveBeenCalled()
})

it('lists and previews the 200-coin Light trails effect for each car', async () => {
  const request = vi.fn().mockResolvedValue(live)
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  for (const name of ['Blue', 'Red', 'Green', 'Yellow']) {
    const card = listing(workspace.element, `${name} · Light trails`)
    expect(field(card, 'Base price (coins)').valueAsNumber).toBe(200)
  }
  chooseListing(workspace.element, 'Blue · Light trails')
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ car: 'blue', item: 'lightTrails' }))
  expect(workspace.element.querySelector('.shop-studio-preview-terms')?.textContent).toBe('Available · 200 coins')
  expect(request).toHaveBeenCalledExactlyOnceWith()
})

it('shows one selected editor, previews it, and keeps independent listing edits for publish', async () => {
  const request = vi.fn().mockResolvedValueOnce(live).mockResolvedValueOnce({ config: published, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  await workspace.refresh()

  const blue = listing(workspace.element, 'Blue · Light trails')
  const red = listing(workspace.element, 'Red · Light trails')
  const select = chooseListing(workspace.element, 'Blue · Light trails')
  expect(select.value).toBe('Blue · Light trails')
  expect(blue.hidden).toBe(false)
  expect(red.hidden).toBe(true)
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ car: 'blue', item: 'lightTrails' }))
  chooseListing(workspace.element, 'Red · Light trails')
  expect(blue.hidden).toBe(true)
  expect(red.hidden).toBe(false)
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ car: 'red', item: 'lightTrails' }))
  expect(action(workspace.element, 'publish').disabled).toBe(true)
  expect(request).toHaveBeenCalledExactlyOnceWith()

  chooseListing(workspace.element, 'Blue · Light trails')
  const bluePrice = field(blue, 'Base price (coins)')
  bluePrice.value = '225'
  bluePrice.dispatchEvent(new Event('input', { bubbles: true }))
  chooseListing(workspace.element, 'Red · Light trails')
  const redPrice = field(red, 'Base price (coins)')
  redPrice.value = '250'
  redPrice.dispatchEvent(new Event('input', { bubbles: true }))
  chooseListing(workspace.element, 'Blue · Light trails')
  expect(bluePrice.value).toBe('225')
  chooseListing(workspace.element, 'Red · Light trails')
  expect(redPrice.value).toBe('250')
  expect(blue.hidden).toBe(true)
  expect(red.hidden).toBe(false)

  action(workspace.element, 'publish').click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  const expectedListings = DEFAULT_SHOP_CONFIG.listings.map(item =>
    item.car === 'blue' && item.item === 'lightTrails' ? { ...item, price: 225 }
      : item.car === 'red' && item.item === 'lightTrails' ? { ...item, price: 250 } : item)
  expect(request).toHaveBeenLastCalledWith({
    expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: DEFAULT_SHOP_CONFIG.rate, listings: expectedListings,
  })
})

it('brings a hidden invalid listing into view and blocks its publication', async () => {
  const request = vi.fn().mockResolvedValue(live)
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  const blue = listing(workspace.element, 'Blue · Light trails')
  chooseListing(workspace.element, 'Blue · Light trails')
  const price = field(blue, 'Base price (coins)')
  price.value = '0'
  price.dispatchEvent(new Event('input', { bubbles: true }))
  const select = chooseListing(workspace.element, 'Red · Light trails')
  expect(blue.hidden).toBe(true)

  action(workspace.element, 'publish').click()
  expect(select.value).toBe('Blue · Light trails')
  expect(blue.hidden).toBe(false)
  expect(workspace.element.textContent).toContain('Enter a whole base price')
  expect(request).toHaveBeenCalledExactlyOnceWith()
})

it('opens an incomplete schedule on another listing without sending a partial draft', async () => {
  const request = vi.fn().mockResolvedValue(live)
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  chooseListing(workspace.element, 'Blue · Light trails')
  const blue = listing(workspace.element, 'Blue · Light trails')
  const starts = field(blue, 'Listing starts (UTC)')
  starts.value = '2027-01-02T11:00'
  starts.dispatchEvent(new Event('input', { bubbles: true }))
  const picker = chooseListing(workspace.element, 'Red · Light trails')
  expect(workspace.element.querySelector('.shop-studio-preview-terms')?.textContent).toBe('Available · 200 coins')

  action(workspace.element, 'publish').click()
  expect(picker.value).toBe('Blue · Light trails')
  expect(blue.querySelector('details')?.open).toBe(true)
  expect(starts.value).toBe('2027-01-02T11:00')
  expect(blue.querySelector('details [role="alert"]')?.textContent).toContain('Enter both UTC dates')
  const ends = field(blue, 'Listing ends (UTC)')
  ends.value = '2027-01-02T12:00'
  ends.dispatchEvent(new Event('input', { bubbles: true }))
  expect(blue.querySelector('[role="alert"]')).toBeNull()
  expect(request).toHaveBeenCalledExactlyOnceWith()
})

it('preserves millisecond UTC boundaries when editing the exchange rate', async () => {
  const startsAt = Date.parse('2027-01-02T11:00:31.297Z')
  const schedule = { startsAt, endsAt: startsAt + 5000 }
  const listings = DEFAULT_SHOP_CONFIG.listings.map(item => ({ ...item, window: schedule }))
  const request = vi.fn().mockResolvedValue({ config: { ...DEFAULT_SHOP_CONFIG, listings }, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  await workspace.refresh()
  editRate(workspace.element)
  action(workspace.element, 'publish').click()
  expect(request).toHaveBeenLastCalledWith({ expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: 6, listings })
})
