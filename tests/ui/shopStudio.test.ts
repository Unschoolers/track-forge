// @vitest-environment jsdom
import { adminDialogs, dismissAdminDialog } from '@/ui/admin/adminDialog'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { createShopWorkspace, ShopConfigConflict } from '@/ui/admin/shopStudio/workspace'
import { bindStudioOwner } from '@/ui/admin/studioRecovery'
import { installTestDialogs } from '../fixtures/testDialogs'
import { requireFixture } from '../fixtures/requireFixture'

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

function allPrice(root: HTMLElement, item: string): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>(`[aria-label="${item} for all colors"]`)
  if (!input) throw new Error(`Missing all-colors field ${item}`)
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

function openColors(root: HTMLElement, item: string): HTMLButtonElement {
  const toggle = root.querySelector<HTMLButtonElement>(`button[aria-label="${item} by color"]`)
  if (!toggle) throw new Error(`Missing color editor ${item}`)
  toggle.click()
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  return toggle
}

function chooseColor(root: HTMLElement, color: string, item: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${color} · ${item}"]`)
  if (!button) throw new Error(`Missing listing choice ${color} · ${item}`)
  button.click()
  return button
}

afterEach(() => {
  dismissAdminDialog()
  bindStudioOwner()
  localStorage.clear()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it('confirms live publication and displays the actor and exchange-rate change', async () => {
  const request = vi.fn().mockResolvedValueOnce(live).mockResolvedValueOnce({
    config: published, history: [{ config: published, previous: DEFAULT_SHOP_CONFIG, actor: '1234', publishedAt: 100 }],
  })
  const workspace = createShopWorkspace(request, () => true)
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await workspace.refresh()
  editRate(workspace.element)
  action(workspace.element, 'publish').click()
  expect(request).toHaveBeenCalledOnce()
  action(workspace.element, 'publish').click()
  await vi.waitFor(() => expect(workspace.element.textContent).toContain('Owner Google ID 1234'))
  expect(request).toHaveBeenLastCalledWith({ expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: 6, listings: DEFAULT_SHOP_CONFIG.listings })
  expect(workspace.element.textContent).toContain('Exchange rate changed from 5 to 6 coins per SR can.')
  expect(confirm).toHaveBeenCalledTimes(2)
})

it('leaves conflicting edits visible and offers an explicit discard', async () => {
  const request = vi.fn().mockResolvedValueOnce(live).mockRejectedValueOnce(new ShopConfigConflict()).mockResolvedValueOnce({ ...live, config: published })
  const workspace = createShopWorkspace(request, () => true)
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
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

it('opens with all seven prices and previews Light trails for each car without editing the draft', async () => {
  const request = vi.fn().mockResolvedValue(live)
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  const root = workspace.element
  expect(root.querySelectorAll('input[aria-label$="for all colors"]')).toHaveLength(7)
  expect(allPrice(root, 'Light trails').value).toBe('200')
  expect(root.querySelector('[aria-expanded="true"]')).toBeNull()
  openColors(root, 'Light trails')
  for (const name of ['Blue', 'Red', 'Green', 'Yellow']) {
    chooseColor(root, name, 'Light trails')
    expect(field(listing(root, `${name} · Light trails`), 'Base price (coins)').valueAsNumber).toBe(200)
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ car: name.toLowerCase(), item: 'lightTrails' }))
    expect(root.querySelector('.shop-studio-preview-terms')?.textContent).toBe('Available · 200 coins')
  }
  expect(action(root, 'publish').disabled).toBe(true)
  expect(request).toHaveBeenCalledExactlyOnceWith()
})

it('shows mixed all-color prices without changing them until a deliberate group edit', async () => {
  const listings = DEFAULT_SHOP_CONFIG.listings.map(item => item.item === 'metallic' && item.car === 'red' ? { ...item, price: 225 } : item)
  const request = vi.fn().mockResolvedValue({ config: { ...DEFAULT_SHOP_CONFIG, listings }, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  const group = allPrice(workspace.element, 'Metallic')
  expect(group.value).toBe('')
  expect(group.placeholder).toBe('Mixed')
  expect(workspace.element.querySelectorAll('select')).toHaveLength(0)
  const prices = workspace.element.querySelectorAll('.shop-studio-colors:not([hidden]) strong')
  expect([...prices].map(price => price.textContent)).toEqual(['200', '225', '200', '200'])
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  editRate(workspace.element)
  action(workspace.element, 'publish').click()
  await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith({ expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: 6, listings }))
})

it('applies an all-color price edit to matching listings and preserves flags, schedules and other prices', async () => {
  const startsAt = Date.parse('2027-01-02T11:00:31.297Z')
  const endsAt = startsAt + 5000
  const listings = DEFAULT_SHOP_CONFIG.listings.map(item => item.car === 'blue' && item.item === 'metallic'
    ? { ...item, published: false, featured: true, window: { startsAt, endsAt }, discount: { startsAt, endsAt, price: 125 } }
    : item.car === 'red' && item.item === 'metallic' ? { ...item, price: 225 } : item)
  const request = vi.fn().mockResolvedValueOnce({ config: { ...DEFAULT_SHOP_CONFIG, listings }, history: [] }).mockResolvedValueOnce({ config: published, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  await workspace.refresh()
  const group = allPrice(workspace.element, 'Metallic')
  expect(group.value).toBe('')
  expect(group.placeholder).toBe('Mixed')
  group.value = '240'
  group.dispatchEvent(new Event('input', { bubbles: true }))
  action(workspace.element, 'publish').click()
  const expected = listings.map(item => item.item === 'metallic' ? { ...item, price: 240 } : item)
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  expect(request).toHaveBeenLastCalledWith({ expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: DEFAULT_SHOP_CONFIG.rate, listings: expected })
})

it('opens one color editor at a time, previews its selected listing, and keeps individual overrides', async () => {
  const request = vi.fn().mockResolvedValueOnce(live).mockResolvedValueOnce({ config: published, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  await workspace.refresh()

  const group = allPrice(workspace.element, 'Metallic')
  group.value = '230'
  group.dispatchEvent(new Event('input', { bubbles: true }))
  const metallicToggle = openColors(workspace.element, 'Metallic')
  const blueChoice = chooseColor(workspace.element, 'Blue', 'Metallic')
  expect(blueChoice.getAttribute('aria-pressed')).toBe('true')
  const blue = listing(workspace.element, 'Blue · Metallic')
  const red = listing(workspace.element, 'Red · Metallic')
  expect(blue.hidden).toBe(false)
  expect(red.hidden).toBe(true)
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ car: 'blue', item: 'metallic' }))
  expect(workspace.element.querySelector('.shop-studio-preview-terms')?.textContent).toBe('Available · 230 coins')

  const bluePrice = field(blue, 'Base price (coins)')
  bluePrice.value = '250'
  bluePrice.dispatchEvent(new Event('input', { bubbles: true }))
  chooseColor(workspace.element, 'Red', 'Metallic')
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ car: 'red', item: 'metallic' }))
  expect(blue.hidden).toBe(true)
  expect(red.hidden).toBe(false)
  const redPrice = field(red, 'Base price (coins)')
  redPrice.value = '225'
  redPrice.dispatchEvent(new Event('input', { bubbles: true }))
  const lightToggle = openColors(workspace.element, 'Light trails')
  expect(metallicToggle.getAttribute('aria-expanded')).toBe('false')
  expect(lightToggle.getAttribute('aria-expanded')).toBe('true')
  expect(blue.hidden).toBe(true)
  expect(red.hidden).toBe(true)

  openColors(workspace.element, 'Metallic')
  chooseColor(workspace.element, 'Red', 'Metallic')
  expect(bluePrice.value).toBe('250')
  expect(redPrice.value).toBe('225')
  expect(group.placeholder).toBe('Mixed')
  expect(action(workspace.element, 'publish').disabled).toBe(false)
  action(workspace.element, 'publish').click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  const prices = { red: 225, blue: 250, green: 230, yellow: 230 }
  const expectedListings = DEFAULT_SHOP_CONFIG.listings.map(item => item.item === 'metallic' ? { ...item, price: prices[item.car] } : item)
  expect(request).toHaveBeenLastCalledWith({ expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: DEFAULT_SHOP_CONFIG.rate, listings: expectedListings })
})

it('brings a hidden invalid listing into view and blocks its publication', async () => {
  const request = vi.fn().mockResolvedValue(live)
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  openColors(workspace.element, 'Metallic')
  const blue = listing(workspace.element, 'Blue · Metallic')
  chooseColor(workspace.element, 'Blue', 'Metallic')
  const price = field(blue, 'Base price (coins)')
  price.value = '0'
  price.dispatchEvent(new Event('input', { bubbles: true }))
  chooseColor(workspace.element, 'Red', 'Metallic')
  expect(blue.hidden).toBe(true)

  action(workspace.element, 'publish').click()
  expect(blue.hidden).toBe(false)
  expect(workspace.element.textContent).toContain('Enter a whole base price')
  expect(request).toHaveBeenCalledExactlyOnceWith()
})

it('keeps an invalid shared price in the all-colors row for correction', async () => {
  const request = vi.fn().mockResolvedValue(live)
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  const price = allPrice(workspace.element, 'Chrome')
  price.value = ''
  price.dispatchEvent(new Event('input', { bubbles: true }))
  action(workspace.element, 'publish').click()
  expect(workspace.element.querySelector('[role="alert"]')?.textContent).toContain('Chrome · All colors')
  expect(workspace.element.querySelector('[aria-expanded="true"]')).toBeNull()
  expect(request).toHaveBeenCalledExactlyOnceWith()
})

it('reveals a sale conflict when a group price makes an existing sale invalid', async () => {
  const listings = DEFAULT_SHOP_CONFIG.listings.map(item => item.car === 'blue' && item.item === 'metallic'
    ? { ...item, discount: { price: 150, startsAt: Date.parse('2027-01-02T10:00Z'), endsAt: Date.parse('2027-01-02T12:00Z') } }
    : item)
  const request = vi.fn().mockResolvedValue({ config: { ...DEFAULT_SHOP_CONFIG, listings }, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  const group = allPrice(workspace.element, 'Metallic')
  group.value = '100'
  group.dispatchEvent(new Event('input', { bubbles: true }))
  action(workspace.element, 'publish').click()
  const blue = listing(workspace.element, 'Blue · Metallic')
  expect(blue.hidden).toBe(false)
  expect(blue.querySelector('details')?.open).toBe(true)
  expect(blue.querySelector('[role="alert"]')?.textContent).toContain('A sale needs a price below the base price')
  expect(request).toHaveBeenCalledExactlyOnceWith()
})

it('opens an incomplete schedule on another listing without sending a partial draft', async () => {
  const request = vi.fn().mockResolvedValue(live)
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  openColors(workspace.element, 'Light trails')
  chooseColor(workspace.element, 'Blue', 'Light trails')
  const blue = listing(workspace.element, 'Blue · Light trails')
  const starts = field(blue, 'Listing starts (UTC)')
  starts.value = '2027-01-02T11:00'
  starts.dispatchEvent(new Event('input', { bubbles: true }))
  chooseColor(workspace.element, 'Red', 'Light trails')
  expect(workspace.element.querySelector('.shop-studio-preview-terms')?.textContent).toBe('Available · 200 coins')

  action(workspace.element, 'publish').click()
  expect(blue.hidden).toBe(false)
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
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  await workspace.refresh()
  editRate(workspace.element)
  action(workspace.element, 'publish').click()
  await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith({ expectedRevision: DEFAULT_SHOP_CONFIG.revision, rate: 6, listings }))
})


const owner = 'a'.repeat(64)
const recoveryKey = `wheeligans:studio:v1:${owner}:shop:new`

function recoveryButton(root: HTMLElement, action: string) {
  return requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="admin-${action}"]`))
}

function editDate(root: HTMLElement, label: string, value: string) {
  const date = field(root, label)
  date.value = value
  date.dispatchEvent(new Event('input', { bubbles: true }))
}

it('recovers the shop draft and its dates only on request, and clears it after confirmed publication', async () => {
  bindStudioOwner(owner)
  const original = createShopWorkspace(vi.fn().mockResolvedValue(live), () => true)
  await original.refresh()
  editRate(original.element)
  openColors(original.element, 'Metallic')
  chooseColor(original.element, 'Blue', 'Metallic')
  const blue = listing(original.element, 'Blue · Metallic')
  editDate(blue, 'Listing starts (UTC)', '2030-05-03T10:00')
  editDate(blue, 'Listing ends (UTC)', '2030-05-04T09:00')
  const copy = requireFixture(localStorage.getItem(recoveryKey))
  expect(Object.keys(JSON.parse(copy).draft)).toEqual(['revision', 'rate', 'listings'])
  original.dispose()
  expect(localStorage.getItem(recoveryKey)).toBe(copy)

  const request = vi.fn().mockResolvedValueOnce(live).mockResolvedValueOnce(live).mockResolvedValueOnce({ config: published, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  expect(field(workspace.element, 'Coins per eligible SR can').value).toBe('5')
  expect(recoveryButton(workspace.element, 'restore-copy').closest('.admin-recovery')?.nextElementSibling?.className).toBe('shop-studio-form')
  recoveryButton(workspace.element, 'restore-copy').click()
  await vi.waitFor(() => expect(field(workspace.element, 'Coins per eligible SR can').value).toBe('6'))
  openColors(workspace.element, 'Metallic')
  chooseColor(workspace.element, 'Blue', 'Metallic')
  const restored = listing(workspace.element, 'Blue · Metallic')
  expect(field(restored, 'Listing starts (UTC)').value).toMatch(/^2030-05-03T10:00/)
  expect(field(restored, 'Listing ends (UTC)').value).toMatch(/^2030-05-04T09:00/)

  onTestFinished(installTestDialogs())
  document.body.append(workspace.element)
  const publish = action(workspace.element, 'publish')
  publish.focus()
  publish.click()
  const dialog = requireFixture(document.querySelector<HTMLDialogElement>('dialog[open]'))
  expect(dialog.textContent).toContain('Exchange rate · 5 → 6 coins per SR can')
  expect(dialog.textContent).not.toContain('0 listings')
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  expect(document.activeElement).toBe(publish)
  expect(localStorage.getItem(recoveryKey)).toBe(copy)
  expect(request).toHaveBeenCalledTimes(2)

  publish.click()
  recoveryButton(document.body, 'review-accept').click()
  await vi.waitFor(() => expect(localStorage.getItem(recoveryKey)).toBeNull())
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ expectedRevision: live.config.revision, rate: 6 }))
})

it('checks for a newer live revision before restoring and keeps the conflicting copy until discarded', async () => {
  bindStudioOwner(owner)
  const original = createShopWorkspace(vi.fn().mockResolvedValue(live), () => true)
  await original.refresh()
  const rate = editRate(original.element)
  rate.value = '7'
  rate.dispatchEvent(new Event('input', { bubbles: true }))
  const copy = requireFixture(localStorage.getItem(recoveryKey))
  original.dispose()

  const request = vi.fn().mockResolvedValueOnce(live).mockResolvedValueOnce({ config: published, history: [] })
  const workspace = createShopWorkspace(request, () => true)
  await workspace.refresh()
  recoveryButton(workspace.element, 'restore-copy').click()
  await vi.waitFor(() => expect(workspace.element.textContent).toContain('This copy no longer matches the editor.'))
  expect(field(workspace.element, 'Coins per eligible SR can').value).toBe('6')
  expect(action(workspace.element, 'publish').disabled).toBe(true)
  expect(localStorage.getItem(recoveryKey)).toBe(copy)

  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  recoveryButton(workspace.element, 'discard-copy').click()
  await vi.waitFor(() => expect(localStorage.getItem(recoveryKey)).toBeNull())
})
