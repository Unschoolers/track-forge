// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { newQuestLedger } from '@/domain/progression/quests'
import { SHOP_EFFECTS } from '@/domain/progression/shopCatalog'
import type { ShopWallet } from '@/domain/progression/shopWallet'
import type { EquipGarageItem } from '@/ui/components/garageEquipment'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { requireFixture } from '../fixtures/requireFixture'

const shop: ShopWallet = {
  coins: 15, owned: [...SHOP_EFFECTS.map(item => ({ car: 'green' as const, item })), { car: 'green', item: 'chrome' }],
  equipped: { green: { streaks: 'white', neon: 'teal', finish: 'chrome' } },
}
const snapshot = {
  shop, error: null, ledger: { ...newQuestLedger(0), paintGarage: {
    green: { owned: ['teal', 'yellow'], equipped: 'yellow' }, yellow: { owned: ['white'], equipped: 'factory' },
  } as const },
}

function mount() {
  const equip = vi.fn<EquipGarageItem>().mockResolvedValue(shop)
  const close = vi.fn()
  const modal = createGarageModal(undefined, 'green', { equip, close, save: vi.fn(), paint: vi.fn() },
    { initialPaint: snapshot, restoreTab: 'paint' })
  document.body.append(modal)
  const find = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  const control = (name: string) => requireFixture(find(name))
  return { equip, close, modal, control, find }
}

afterEach(() => document.body.replaceChildren())

it.each(SHOP_EFFECTS)('opens an earned palette for %s and saves only that effect', async effect => {
  const { modal, control, equip, find } = mount()
  const name = `garage-color-${effect}`
  equip.mockResolvedValueOnce({ ...shop, equipped: { green: { ...shop.equipped.green, [effect]: 'yellow' } } })
  control(name).click()
  expect(modal.querySelectorAll('.garage-color-picker')).toHaveLength(1)
  expect(modal.querySelectorAll('.garage-color-picker .garage-shop-colors .garage-shop-action')).toHaveLength(3)
  expect(modal.querySelectorAll('[data-action^="garage-toggle-"]')).toHaveLength(0)
  expect(find('garage-color-none')).not.toBeNull()
  expect(find('shop-color-gold')).toBeNull()
  expect(control('shop-color-white').getAttribute('aria-pressed')).toBe(String(effect === 'streaks'))
  control('shop-color-yellow').click()
  expect(equip).toHaveBeenCalledExactlyOnceWith('green', { effect, color: 'yellow' })
  expect(find('shop-color-yellow')).toBeNull()
  expect(control(name).disabled).toBe(true)
  await vi.waitFor(() => expect(control(name).textContent).toContain('Yellow'))
  if (effect !== 'streaks') expect(control('garage-color-streaks').textContent).toContain('White')
})

it('dismisses without writing on Back, Escape, outside tap or reselect, then restores the trigger', () => {
  const { control, close, equip, modal } = mount()
  const button = control('garage-color-streaks')
  control('garage-color-smoke').click()
  control('garage-color-close').click()
  expect(document.activeElement).toBe(control('garage-color-smoke'))
  button.click()
  control('close-dialog').click()
  expect(close).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(button)
  button.click()
  control('shop-color-white').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(document.activeElement).toBe(button)
  button.click()
  requireFixture(modal.querySelector<HTMLElement>('.garage-color-overlay')).click()
  expect(document.activeElement).toBe(button)
  button.click()
  control('shop-color-white').click()
  expect(equip).not.toHaveBeenCalled()
  control('close-dialog').click()
  expect(close).toHaveBeenCalledOnce()
})

it('discards stale pickers and blocks unavailable, unowned and read-only edits', () => {
  const { modal, control, find, equip } = mount()
  control('garage-color-neon').click()
  const stale = control('shop-color-yellow')
  refreshGarageModal(modal, { ...snapshot, readOnly: true }, null)
  stale.click()
  expect(find('shop-color-yellow')).toBeNull()
  expect(control('garage-color-neon').disabled).toBe(true)
  refreshGarageModal(modal, { ...snapshot, unavailable: true }, null)
  expect(find('garage-color-neon')).toBeNull()
  refreshGarageModal(modal, snapshot, null)
  control('garage-next').click()
  expect(find('garage-color-neon')).toBeNull()
  expect(equip).not.toHaveBeenCalled()
})

it('clears an active effect through None and treats None as a no-op when already clear', async () => {
  const { control, equip, find } = mount()
  equip.mockResolvedValueOnce({ ...shop, equipped: { green: { neon: 'teal', finish: 'chrome' } } })
  control('garage-color-streaks').click()
  expect(control('garage-color-none').getAttribute('aria-pressed')).toBe('false')
  control('garage-color-none').click()
  expect(equip).toHaveBeenCalledExactlyOnceWith('green', { effect: 'streaks', color: undefined })
  await vi.waitFor(() => expect(control('garage-color-streaks').textContent).toContain('None'))
  expect(control('garage-color-neon').textContent).toContain('Teal')
  control('garage-color-streaks').click()
  expect(control('garage-color-none').getAttribute('aria-pressed')).toBe('true')
  expect(document.activeElement).toBe(control('garage-color-none'))
  control('garage-color-none').click()
  expect(find('garage-color-none')).toBeNull()
  expect(equip).toHaveBeenCalledOnce()
})

it('keeps the confirmed color after a failed save', async () => {
  const { control, equip, modal } = mount()
  equip.mockRejectedValueOnce(new Error('Reconnect to equip.'))
  control('garage-color-streaks').click()
  control('shop-color-teal').click()
  await vi.waitFor(() => expect(modal.querySelector('.garage-equipment [role="alert"]')?.textContent).toBe('Reconnect to equip.'))
  expect(control('garage-color-streaks').textContent).toContain('White')
})

it('keeps finish selection in Appearance and restores Matte without a color write', () => {
  const { control, equip } = mount()
  control('garage-finish-chrome').click()
  control('garage-finish-matte').click()
  expect(equip).toHaveBeenCalledExactlyOnceWith('green', { finish: undefined })
})
