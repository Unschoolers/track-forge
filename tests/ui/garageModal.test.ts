// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createGarageModal } from '@/ui/modals/garageModal'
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
  it('restores saved values and explicitly identifies draft-only behavior', () => {
    const close = vi.fn()
    const modal = createGarageModal(DEFAULT_PLAYER_BUILDS, 'yellow', { close, save: vi.fn() })
    expect(modal.querySelector('[data-action="garage-car-yellow"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.textContent).toContain('AI opponents always remain stock')
    modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
    expect(close).toHaveBeenCalledOnce()
  })
})
