// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPaintInventory, paintTotal } from '@/domain/progression/carPaint'
import { newQuestLedger } from '@/domain/progression/quests'
import type { ShopCommand, ShopReceipt } from '@/domain/progression/shopCommand'
import { SHOP_EFFECTS, SHOP_FINISHES } from '@/domain/progression/shopCatalog'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { createShopModal, refreshShopModal, type ShopStorefrontActions, type ShopStorefrontModel, type ShopStorefrontRequest } from '@/ui/modals/shopModal'
import { requireFixture } from '../fixtures/requireFixture'

const now = 1_000
const inventory = { ...createPaintInventory(), gold: 6, silver: 8, yellow: 30 }
const model: ShopStorefrontModel = {
  car: 'blue',
  item: 'metallic',
  now,
  accountScope: 'qa-account-1',
  config: DEFAULT_SHOP_CONFIG,
  revision: 4,
  ledger: {
    ...newQuestLedger(now), inventory, balance: paintTotal(inventory),
    paintGarage: { red: { owned: ['gold'], equipped: 'gold' }, blue: { owned: ['silver'], equipped: 'factory' } },
  },
  wallet: { coins: 153, owned: [], equipped: {} },
}

function receipt(request: ShopStorefrontRequest, credited: number, spent: number, balance: number): ShopReceipt {
  const operationId = 'qa-operation-1'
  const command: ShopCommand = { ...request, operationId }
  return { command, operationId, timestamp: now, credited, spent, balance }
}

function mount(initial: ShopStorefrontModel = model, extra: Partial<ShopStorefrontActions> = {}) {
  const actions = {
    close: vi.fn(),
    submit: vi.fn<ShopStorefrontActions['submit']>(),
    purchaseConfirmed: vi.fn(),
    testDrive: vi.fn(),
    ...extra,
  }
  const modal = createShopModal(initial, actions)
  document.body.append(modal)
  const find = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  const control = (name: string) => requireFixture(find(name))
  return { actions, modal, find, control }
}

afterEach(() => document.body.replaceChildren())

it('shows an effect purchase on the equipped finish and preserves the other two effects', async () => {
  const submit = vi.fn<ShopStorefrontActions['submit']>(async request => ({ ok: true, receipt: receipt(request, 0, 100, 53) }))
  const { control, actions } = mount({ ...model, item: 'neon', color: 'gold',
    wallet: { coins: 153, owned: [{ car: 'blue', item: 'chrome' }, { car: 'blue', item: 'smoke' }, { car: 'blue', item: 'streaks' }],
      equipped: { blue: { finish: 'chrome', streaks: 'silver', smoke: 'gold' } } },
  }, { submit })
  control('shop-buy').click()
  control('shop-review').click()
  control('shop-confirm').click()
  await vi.waitFor(() => expect(actions.purchaseConfirmed).toHaveBeenCalledWith(expect.anything(),
    expect.objectContaining({ car: 'blue', finish: 'chrome', neon: 'gold', smoke: 'gold', streaks: 'silver' })))
})

it('purchases Light trails for one car and previews the existing finish and other effects', async () => {
  const submit = vi.fn<ShopStorefrontActions['submit']>(async request => ({ ok: true, receipt: receipt(request, 0, 200, 50) }))
  const { control, actions, modal } = mount({ ...model, item: 'lightTrails', color: 'gold',
    wallet: { coins: 250, owned: [{ car: 'red', item: 'lightTrails' }, { car: 'blue', item: 'chrome' },
      { car: 'blue', item: 'smoke' }, { car: 'blue', item: 'streaks' }, { car: 'blue', item: 'neon' }],
      equipped: { blue: { finish: 'chrome', streaks: 'silver', smoke: 'gold', neon: 'silver' } } },
  }, { submit })
  expect(control('shop-buy').textContent).toBe('Buy')
  expect(requireFixture(modal.querySelector('.shop-purchase-dock')).textContent).toContain('200 coins')
  control('shop-buy').click()
  control('shop-review').click()
  control('shop-confirm').click()
  expect(submit).toHaveBeenCalledWith({
    kind: 'purchase', key: { car: 'blue', item: 'lightTrails' }, expectedRevision: 4,
    price: 200, rate: 5, offerRevision: DEFAULT_SHOP_CONFIG.revision, lines: [],
  }, expect.any(AbortSignal))
  await vi.waitFor(() => expect(actions.purchaseConfirmed).toHaveBeenCalledWith(expect.anything(),
    expect.objectContaining({ car: 'blue', finish: 'chrome', neon: 'silver', smoke: 'gold', streaks: 'silver', lightTrails: 'gold' })))
})

it('shows each catalog name once and puts the selected price in the purchase dock', () => {
  const { control, modal } = mount()
  refreshShopModal(modal, model)
  const catalog = requireFixture(modal.querySelector('.shop-product-group'))
  expect(modal.querySelectorAll('.shop-wallet')).toHaveLength(1)
  expect(catalog.querySelectorAll('[data-cosmetic]')).toHaveLength(SHOP_FINISHES.length)
  expect(control('shop-item-metallic').textContent).toBe('Metallic')
  expect(control('shop-item-metallic').getAttribute('aria-label')).toContain('200 coins')
  expect(catalog.textContent).not.toContain('coins')
  expect(requireFixture(modal.querySelector('.shop-purchase-dock')).textContent).toContain('200 coins')
  expect(control('shop-exchange').getAttribute('aria-label')).toBe('Sell spare Super Rare cans (153 coins)')
  expect(control('shop-exchange').textContent).toContain('153 coins')
  expect(control('shop-buy').textContent).toBe('Get coins')
  control('shop-category-effects').click()
  expect(catalog.isConnected).toBe(false)
  expect(control('shop-item-smoke').textContent).toBe('Tire smoke')
  expect(control('shop-item-lightTrails').textContent).toBe('Light trails')
  expect(modal.querySelectorAll('[data-cosmetic]')).toHaveLength(SHOP_EFFECTS.length)
})

describe('player Shop checkout', () => {
  it('opens the supplied item category and retains the explicit selection on refresh', () => {
    const { control, find, modal } = mount({ ...model, item: 'neon' })
    expect(control('shop-category-effects').getAttribute('aria-pressed')).toBe('true')
    expect(control('shop-item-neon').getAttribute('aria-pressed')).toBe('true')
    expect(find('shop-item-metallic')).toBeNull()
    control('shop-category-finishes').click()
    control('shop-item-metallic').click()
    refreshShopModal(modal, { ...model, item: 'neon' })
    expect(control('shop-item-metallic').getAttribute('aria-pressed')).toBe('true')
    expect(control('shop-category-finishes').getAttribute('aria-pressed')).toBe('true')
  })

  it('opens the featured offer across categories after loading and preserves later choices', () => {
    const initial = { ...model, item: undefined }
    const { control, modal, find } = mount({ ...initial, config: { ...model.config, listings: [] } })
    expect(find('shop-buy')).toBeNull()
    const config = { ...model.config, listings: model.config.listings.map(listing =>
      listing.item === 'neon' ? { ...listing, featured: true } : listing) }
    refreshShopModal(modal, { ...initial, config })
    expect(control('shop-category-effects').getAttribute('aria-pressed')).toBe('true')
    expect(control('shop-item-neon').getAttribute('aria-pressed')).toBe('true')
    expect(control('shop-item-neon').getAttribute('aria-label')).toContain('Featured')
    control('shop-category-finishes').click()
    control('shop-item-metallic').click()
    refreshShopModal(modal, { ...initial, config })
    expect(control('shop-item-metallic').getAttribute('aria-pressed')).toBe('true')
  })

  it('uses Buy when the selected offer is affordable', () => {
    const { control } = mount({ ...model, wallet: { ...model.wallet, coins: 200 } })
    expect(control('shop-buy').textContent).toBe('Buy')
    control('shop-buy').click()
    expect(control('shop-review').disabled).toBe(false)
  })

  it('reviews the exact mixed-color sale and confirms only once with the displayed change', async () => {
    const submit = vi.fn<ShopStorefrontActions['submit']>(async request => ({ ok: true, receipt: receipt(request, 50, 200, 3) }))
    const { control, actions, modal, find } = mount(model, { submit })
    control('shop-buy').click()
    expect(find('shop-cans-yellow-max')).toBeNull()
    control('shop-cans-silver-decrease').click()
    expect(control('shop-review').disabled).toBe(true)
    control('shop-cans-gold-increase').click()
    control('shop-review').click()
    expect(modal.textContent).toContain('7 Silver cans')
    expect(modal.textContent).toContain('3 Gold cans')
    expect(modal.textContent).toContain('Price: 200 coins')
    expect(modal.textContent).toContain('Coins added: 50')
    expect(modal.textContent).toContain('Coins remaining: 3')
    expect(submit).not.toHaveBeenCalled()
    const confirm = control('shop-confirm')
    confirm.click()
    confirm.click()
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledWith({
      kind: 'purchase', key: { car: 'blue', item: 'metallic' }, expectedRevision: 4,
      price: 200, rate: 5, offerRevision: DEFAULT_SHOP_CONFIG.revision,
      lines: [{ color: 'silver', count: 7 }, { color: 'gold', count: 3 }],
    }, expect.any(AbortSignal))
    await vi.waitFor(() => expect(actions.purchaseConfirmed).toHaveBeenCalledTimes(1))
  })

  it('invalidates a review on a changed price and requires confirmation again', () => {
    const { control, actions, modal, find } = mount()
    control('shop-buy').click()
    control('shop-review').click()
    const stale = control('shop-confirm')
    const config = { ...model.config, revision: model.config.revision + 1,
      listings: model.config.listings.map(listing => listing.car === 'blue' && listing.item === 'metallic'
        ? { ...listing, price: 180 } : listing) }
    refreshShopModal(modal, { ...model, config })
    stale.click()
    expect(actions.submit).not.toHaveBeenCalled()
    expect(find('shop-confirm')).toBeNull()
    expect(modal.textContent).toContain('Shop terms changed.')
    expect(control('shop-review').disabled).toBe(true)
  })

  it('shows a scheduled featured price, can filter categories, and scopes ownership to one car', () => {
    const config = { ...model.config, listings: model.config.listings.map(listing =>
      listing.car === 'blue' && listing.item === 'metallic'
        ? { ...listing, featured: true, discount: { price: 150, startsAt: 0, endsAt: 2_000 } } : listing) }
    const { control, find, modal } = mount({ ...model, config, wallet: {
      ...model.wallet, owned: [{ car: 'red', item: 'metallic' }],
    } })
    expect(control('shop-item-metallic').getAttribute('aria-label')).toContain('Featured')
    expect(requireFixture(modal.querySelector('.shop-purchase-dock')).textContent).toContain('150 coins')
    expect(modal.querySelector('del')?.textContent).toBe('200 coins')
    control('shop-category-effects').click()
    expect(find('shop-item-metallic')).toBeNull()
    control('shop-category-finishes').click()
    control('shop-car-red').click()
    control('shop-item-metallic').click()
    expect(control('shop-equip').textContent).toBe('Equip')
    expect(find('shop-buy')).toBeNull()
  })

  it('keeps each earned effect color independent while switching finishes on the same car', () => {
    const owned = (['chrome', 'pearlescent', 'neon', 'streaks', 'smoke', 'lightTrails'] as const).map(item => ({ car: 'blue' as const, item }))
    const equipped = { blue: { finish: 'chrome', neon: 'gold', smoke: 'silver', streaks: 'gold', lightTrails: 'silver' } } as const
    const { actions, control } = mount({ ...model, wallet: { coins: 0, owned, equipped } })
    control('shop-category-effects').click()
    control('shop-item-smoke').click()
    expect(control('shop-color-silver').getAttribute('aria-pressed')).toBe('true')
    control('shop-color-gold').click()
    control('shop-item-streaks').click()
    expect(control('shop-color-gold').getAttribute('aria-pressed')).toBe('true')
    control('shop-category-finishes').click()
    control('shop-item-pearlescent').click()
    control('shop-equip').click()
    expect(actions.submit).toHaveBeenCalledWith({
      kind: 'equip', car: 'blue', expectedRevision: 4, equipment: { ...equipped.blue, finish: 'pearlescent' },
    }, expect.any(AbortSignal))
  })

  it('tries only the chosen Light trails color before purchase without mutating equipment', () => {
    const { control, actions } = mount({ ...model, item: 'lightTrails',
      wallet: { ...model.wallet, owned: [{ car: 'blue', item: 'neon' }], equipped: { blue: { neon: 'gold' } } },
    })
    control('shop-color-silver').click()
    control('shop-drive').click()
    expect(actions.testDrive).toHaveBeenCalledWith({ car: 'blue', paint: 'factory', finish: 'matte', lightTrails: 'silver' }, expect.any(AbortSignal))
    expect(actions.submit).not.toHaveBeenCalled()
  })

  it.each(['equip', 'recolor', 'remove'] as const)('%ss Light trails independently of other cosmetics', mode => {
    const others = { finish: 'chrome', neon: 'gold', smoke: 'silver', streaks: 'gold' } as const
    const owned = (['chrome', 'neon', 'streaks', 'smoke', 'lightTrails'] as const).map(item => ({ car: 'blue' as const, item }))
    const equipped = { ...others, ...(mode !== 'equip' ? { lightTrails: 'silver' as const } : {}) }
    const { control, actions } = mount({ ...model, item: 'lightTrails', wallet: { coins: 0, owned, equipped: { blue: equipped } } })
    if (mode !== 'remove') control('shop-color-gold').click()
    expect(control('shop-equip').textContent).toBe({ equip: 'Equip', recolor: 'Change color', remove: 'Remove' }[mode])
    control('shop-equip').click()
    expect(actions.submit).toHaveBeenCalledWith({
      kind: 'equip', car: 'blue', expectedRevision: 4,
      equipment: { ...others, ...(mode !== 'remove' ? { lightTrails: 'gold' } : {}) },
    }, expect.any(AbortSignal))
  })

  it('uses Max for a standalone exchange and keeps ownership separate from equipment', () => {
    const { control, actions, modal } = mount({ ...model, startInExchange: true })
    control('shop-cans-gold-max').click()
    control('shop-review').click()
    expect(modal.textContent).toContain('6 Gold cans')
    expect(modal.textContent).toContain('Coins remaining: 183')
    control('shop-confirm').click()
    expect(actions.submit).toHaveBeenCalledWith({
      kind: 'sale', expectedRevision: 4, offerRevision: DEFAULT_SHOP_CONFIG.revision, rate: 5, lines: [{ color: 'gold', count: 6 }],
    }, expect.any(AbortSignal))
  })

  it('previews the selected cosmetic in a test drive without changing ownership', async () => {
    const { control, actions } = mount()
    control('shop-drive').click()
    expect(actions.testDrive).toHaveBeenCalledWith(expect.objectContaining({ car: 'blue', finish: 'metallic' }), expect.any(AbortSignal))
    expect(actions.submit).not.toHaveBeenCalled()
    await Promise.resolve()
  })

  it('keeps equipped ownership separate from removing the finish', () => {
    const { control, actions } = mount({ ...model, wallet: {
      coins: 0, owned: [{ car: 'blue', item: 'metallic' }], equipped: { blue: { finish: 'metallic', neon: 'gold' } },
    } })
    expect(control('shop-equip').textContent).toBe('Remove')
    control('shop-equip').click()
    expect(actions.submit).toHaveBeenCalledWith({
      kind: 'equip', car: 'blue', expectedRevision: 4, equipment: { neon: 'gold' },
    }, expect.any(AbortSignal))
  })

  it('exposes the account action for guests without changing the checkout', () => {
    const secureAccount = vi.fn()
    const { control } = mount({ ...model, guest: true }, { secureAccount })
    control('shop-secure-account').click()
    expect(secureAccount).toHaveBeenCalledOnce()
    expect(control('shop-buy').textContent).toBe('Get coins')
  })

  it('equips existing ownership when its offer is unpublished, preserving the other equipped effect', () => {
    const { control, actions } = mount({ ...model, wallet: {
      coins: 0, owned: [{ car: 'blue', item: 'metallic' }, { car: 'blue', item: 'neon' }], equipped: { blue: { neon: 'gold' } },
    }, config: { ...model.config, listings: [] } })
    control('shop-equip').click()
    expect(actions.submit).toHaveBeenCalledWith({
      kind: 'equip', car: 'blue', expectedRevision: 4, equipment: { finish: 'metallic', neon: 'gold' },
    }, expect.any(AbortSignal))
  })

  it('abandons an old account’s review and aborts an in-flight action without showing its receipt', async () => {
    let complete: ((request: ShopStorefrontRequest) => void) | undefined
    const submit = vi.fn<ShopStorefrontActions['submit']>(() => new Promise(resolve => {
      complete = request => resolve({ ok: true, receipt: receipt(request, 50, 200, 3) })
    }))
    const { control, actions, modal, find } = mount(model, { submit })
    control('shop-buy').click()
    control('shop-review').click()
    control('shop-confirm').click()
    const [request, signal] = requireFixture(submit.mock.calls[0])
    refreshShopModal(modal, { ...model, accountScope: 'qa-account-2', car: 'red', item: undefined })
    requireFixture(complete)(request)
    await Promise.resolve()
    expect(signal.aborted).toBe(true)
    expect(actions.purchaseConfirmed).not.toHaveBeenCalled()
    expect(find('shop-confirm')).toBeNull()
    expect(control('shop-car-red').getAttribute('aria-pressed')).toBe('true')
  })

  it('returns from confirmation to checkout and back to the product without submitting', () => {
    const { control, actions } = mount()
    control('shop-buy').click()
    control('shop-review').click()
    control('shop-review-back').click()
    expect(document.activeElement).toBe(control('shop-review'))
    control('close-dialog').click()
    expect(document.activeElement).toBe(control('shop-buy'))
    expect(actions.submit).not.toHaveBeenCalled()
    expect(actions.close).not.toHaveBeenCalled()
  })

  it.each([['neon', 'Neon'], ['lightTrails', 'Light trails']] as const)('blocks %s checkout and trial until a color is earned', (item, label) => {
    const { control, modal } = mount({ ...model, item, ledger: newQuestLedger(now) })
    expect(modal.textContent).toContain(`Unlock a paint color to preview ${label}.`)
    expect(control('shop-buy').disabled).toBe(true)
    expect(control('shop-drive').disabled).toBe(true)
  })
})

it('previews the chosen car while loading and only reports a confirmed empty catalog', () => {
  const empty = { ...model, config: { ...model.config, listings: [] } }
  const { modal, control } = mount({ ...empty, unavailable: 'Loading Shop…' })
  expect(modal.textContent).not.toContain('No offers')
  control('shop-car-green').click()
  expect(modal.querySelector('.shop-vehicle-art img')?.getAttribute('alt')).toBe('Green')
  expect(control('shop-exchange').disabled).toBe(true)
  refreshShopModal(modal, empty)
  expect(modal.textContent).toContain('No offers')
  expect(control('shop-car-green').getAttribute('aria-pressed')).toBe('true')
})

it('keeps cached products browsable with transactions and test drives locked until refreshed', () => {
  const { modal, control } = mount({ ...model, unavailable: 'Checking prices and inventory…' })
  expect(control('shop-buy').disabled).toBe(true)
  expect(control('shop-drive').disabled).toBe(true)
  refreshShopModal(modal, model)
  expect(control('shop-buy').disabled).toBe(false)
})

it('groups the car and picker separately from effect colors and checkout', () => {
  const { modal, control } = mount()
  control('shop-category-effects').click()
  control('shop-item-neon').click()
  const showroom = requireFixture(modal.querySelector('.shop-showroom'))
  expect(showroom.contains(control('shop-car-blue'))).toBe(true)
  expect(control('shop-car-blue').getAttribute('aria-label')).toBe('Blue')
  expect(showroom.querySelector('.garage-shop-colors')).toBeNull()
  control('shop-color-gold').click()
  expect(modal.querySelector('.shop-color-caption')?.textContent).toContain('Gold')
  const dock = requireFixture(modal.querySelector('.shop-controls .shop-purchase-dock'))
  expect(dock.contains(control('shop-drive'))).toBe(true)
  expect(dock.contains(control('shop-buy'))).toBe(true)
})
