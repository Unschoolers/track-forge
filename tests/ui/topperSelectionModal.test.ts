// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { TOPPER_COLORS, TOPPER_ICONS } from '@/application/multiplayer/playerIdentity'
import { createTopperSelectionModal, refreshTopperSelectionModal } from '@/ui/modals/topperSelectionModal'

function snapshot(): AppSnapshot {
  return {
    preferences: { car: 'red', playerIdentity: { icon: 'star', color: 'cyan' } },
    notice: null,
  } as AppSnapshot
}

function click(modal: HTMLElement, action: string): void {
  const choice = modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  if (!choice) throw new Error(`Missing action: ${action}`)
  choice.click()
}

describe('topper selection', () => {
  it('previews all choices and saves the draft only on confirmation', () => {
    const save = vi.fn()
    const close = vi.fn()
    const modal = createTopperSelectionModal(snapshot(), save, close)
    expect(modal.querySelectorAll('[data-icon]')).toHaveLength(Object.keys(TOPPER_ICONS).length)
    expect(modal.querySelectorAll('[data-color]')).toHaveLength(Object.keys(TOPPER_COLORS).length)
    click(modal, 'topper-icon-flame')
    click(modal, 'topper-color-pink')
    expect(save).not.toHaveBeenCalled()
    expect(modal.querySelector('.topper-preview')?.getAttribute('aria-label')).toBe('pink flame topper on the muscle car')
    expect(modal.querySelector('.topper-preview-name')?.textContent).toBe('Inferno')
    expect(modal.querySelector('.topper-preview-color')?.textContent).toBe('pink')
    expect(modal.querySelector('[data-icon="flame"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.querySelector('[data-color="pink"]')?.getAttribute('aria-pressed')).toBe('true')
    click(modal, 'save-topper')
    expect(save).toHaveBeenCalledWith({ icon: 'flame', color: 'pink' })
    expect(close).not.toHaveBeenCalled()
  })

  it('preserves the draft through feedback and cancels without saving', () => {
    const save = vi.fn()
    const close = vi.fn()
    const state = snapshot()
    const modal = createTopperSelectionModal(state, save, close)
    click(modal, 'topper-icon-crown')
    expect(refreshTopperSelectionModal(modal, { ...state, notice: 'Save failed' })).toBe(true)
    expect(modal.querySelector('[role="status"]')?.textContent).toBe('Save failed')
    expect(modal.querySelector('[data-icon="crown"]')?.getAttribute('aria-pressed')).toBe('true')
    click(modal, 'close-dialog')
    expect(close).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
  })
})
