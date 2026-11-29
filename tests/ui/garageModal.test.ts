// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { createPaintInventory } from '@/domain/progression/carPaint'
import { newQuestLedger } from '@/domain/progression/quests'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'

describe('garage modal', () => {
  it('keeps independent drafts, prevents overspending and saves only complete builds', () => {
    const save = vi.fn()
    const modal = createGarageModal(undefined, 'red', { close: vi.fn(), save })
    const control = (action: string): HTMLButtonElement => {
      const result = modal.querySelector<HTMLButtonElement>('[data-action="' + action + '"]')
      if (!result) throw new Error('Missing control: ' + action)
      return result
    }
    expect(control('garage-plus-speed').disabled).toBe(true)
    control('garage-minus-braking').click()
    expect(control('garage-save').disabled).toBe(true)
    expect(control('garage-car-red').dataset.draftState).toBe('incomplete')
    expect(control('garage-car-red').textContent).toContain('+1 free')
    control('garage-car-blue').click()
    expect(control('garage-save').disabled).toBe(true)
    expect(control('garage-plus-speed').disabled).toBe(true)
    control('garage-car-red').click()
    control('garage-plus-speed').click()
    expect(control('garage-car-red').dataset.draftState).toBe('edited')
    expect(control('garage-car-red').textContent).toContain('Edited')
    expect(control('garage-plus-speed').disabled).toBe(true)
    control('garage-save').click()
    expect(save).toHaveBeenCalledWith({ ...DEFAULT_PLAYER_BUILDS,
      red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 10, braking: 6 } }, 'red')
    control('garage-reset').click()
    control('garage-save').click()
    expect(save).toHaveBeenLastCalledWith(DEFAULT_PLAYER_BUILDS, 'red')
  })
  it('keeps the selected car, unfinished performance draft and active Paint tab across a paint purchase', () => {
    const select = vi.fn()
    const save = vi.fn()
    const ledger = { ...newQuestLedger(Date.UTC(2026, 10, 23)), balance: 100, inventory: { ...createPaintInventory(), violet: 100 } }
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save, paint: select }, null, { ledger, error: null })
    const control = (action: string) => {
      const result = modal.querySelector<HTMLButtonElement>('[data-action="' + action + '"]')
      if (!result) throw new Error('Missing control: ' + action)
      return result
    }
    control('garage-minus-braking').click()
    control('garage-paint-tab').click()
    expect(control('garage-save').hidden).toBe(true)
    expect(control('paint-blue-cyan').disabled).toBe(true)
    expect(control('paint-blue-violet').textContent).toContain('100/100 cans')
    control('garage-collection-tab').click()
    const collection = modal.querySelector<HTMLElement>('.garage-collection-panel')
    expect(collection?.hidden).toBe(false)
    const violet = collection?.querySelector('.paint-collection-item[data-paint-color="violet"]')
    expect(violet?.textContent).toContain('Ready to unlock')
    expect(modal.querySelector('.garage-layout')?.hasAttribute('hidden')).toBe(true)
    control('garage-paint-tab').click()
    expect(control('garage-car-blue').dataset.draftState).toBe('incomplete')
    control('paint-blue-violet').click()
    expect(select).toHaveBeenCalledWith('blue', 'violet')
    expect(refreshGarageModal(modal, { ledger: { ...ledger, balance: 0, inventory: createPaintInventory(),
      paintGarage: { blue: { owned: ['violet'], equipped: 'violet' } } }, error: null }, null)).toBe(true)
    expect(control('garage-paint-tab').getAttribute('aria-pressed')).toBe('true')
    expect(control('paint-blue-violet').getAttribute('aria-pressed')).toBe('true')
    expect(control('garage-car-blue').dataset.draftState).toBe('incomplete')
    control('garage-performance-tab').click()
    control('garage-plus-speed').click()
    control('garage-save').click()
    expect(save).toHaveBeenCalledWith({ ...DEFAULT_PLAYER_BUILDS,
      blue: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 7, braking: 5 } }, 'blue')
  })
  it('restores saved values and explicitly identifies draft-only behavior', () => {
    const close = vi.fn()
    const modal = createGarageModal(DEFAULT_PLAYER_BUILDS, 'yellow', { close, save: vi.fn() })
    expect(modal.querySelector('[data-action="garage-car-yellow"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.textContent).toContain('AI opponents always remain stock')
    modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
    expect(close).toHaveBeenCalledOnce()
  })
})
