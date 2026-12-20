// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createGarageModal } from '@/ui/modals/garageModal'
import { MENU_SOUND_EVENT } from '@/ui/menuSound'

function control(modal: HTMLElement, action: string): HTMLButtonElement {
  const button = modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  if (!button) throw new Error(`Missing control ${action}`)
  return button
}

describe('garage sound feedback', () => {
  it('catches only successful build saves', () => {
    const save = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save })
    const sounds = vi.fn()
    modal.addEventListener(MENU_SOUND_EVENT, sounds)
    control(modal, 'garage-minus-braking').click()
    control(modal, 'garage-save').click()
    expect(sounds).not.toHaveBeenCalled()
    control(modal, 'garage-save').click()
    expect(sounds).toHaveBeenCalledOnce()
    expect(sounds.mock.calls[0]?.[0].detail).toBe('garage-lock')
    expect(control(modal, 'garage-save').dataset.skipMenuClick).toBe('true')
  })
})
