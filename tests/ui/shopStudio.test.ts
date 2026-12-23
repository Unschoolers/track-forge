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
    const card = workspace.element.querySelector<HTMLElement>(`[aria-label="${name} · Light trails"]`)
    if (!card) throw new Error(`Missing ${name} Light trails listing`)
    expect(field(card, 'Base price (coins)').valueAsNumber).toBe(200)
  }
  const select = workspace.element.querySelector('select')
  if (!select) throw new Error('Missing listing selector')
  select.value = 'Blue · Light trails'
  select.dispatchEvent(new Event('input', { bubbles: true }))
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ car: 'blue', item: 'lightTrails' }))
  expect(workspace.element.querySelector('.shop-studio-preview-terms')?.textContent).toBe('Available · 200 coins')
  expect(request).toHaveBeenCalledExactlyOnceWith()
})
