// @vitest-environment jsdom
import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it, vi } from 'vitest'
import { createAvatarPicker } from '@/ui/components/avatarPicker'

describe('avatar picker', () => {
  it('selects an owned portrait and can clear it', () => {
    const select = vi.fn()
    const picker = createAvatarPicker([
      { id: 'starter-one', label: 'Racer One', portrait: { starterId: 'starter-one', rarity: 'Common' } },
    ], null, select)
    const clear = requireFixture(picker.querySelector<HTMLButtonElement>('[aria-label="No avatar"]'))
    const portrait = requireFixture(picker.querySelector<HTMLButtonElement>('[aria-label="Racer One"]'))
    expect(clear.getAttribute('aria-pressed')).toBe('true')
    expect(clear.classList.contains('avatar-picker-initial')).toBe(true)
    expect(clear.querySelector('.racer-portrait')).toBeNull()
    expect(clear.classList.contains('active')).toBe(true)
    portrait.click()
    expect(select).toHaveBeenLastCalledWith('starter-one')
    expect(portrait.getAttribute('aria-pressed')).toBe('true')
    expect(portrait.classList.contains('active')).toBe(true)
    expect(clear.getAttribute('aria-pressed')).toBe('false')
    expect(clear.classList.contains('active')).toBe(false)
    clear.click()
    expect(select).toHaveBeenLastCalledWith(null)
    expect(portrait.classList.contains('active')).toBe(false)
    expect(clear.classList.contains('active')).toBe(true)
  })
})

it('keeps the draft while saving and permits retry after an error', async () => {
  const { createAvatarSelectionModal, refreshAvatarSelectionModal } = await import('@/ui/modals/avatarSelectionModal')
  const state = { preferences: {}, quests: null, notice: null } as unknown as import('@/application/appState').AppSnapshot
  const select = vi.fn()
  const modal = createAvatarSelectionModal(state, select, vi.fn())
  requireFixture(modal.querySelector<HTMLButtonElement>('[aria-label="Street Racer"]')).click()
  const save = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="save-avatar"]'))
  refreshAvatarSelectionModal(modal, { ...state, quests: { error: 'Synchronizing cloud inventory…' } } as typeof state)
  expect(save.disabled).toBe(true)
  expect(requireFixture(modal.querySelector<HTMLButtonElement>('[aria-label="Street Racer"]')).disabled).toBe(true)
  refreshAvatarSelectionModal(modal, { ...state, notice: 'Could not save' })
  expect(save.disabled).toBe(false)
  expect(requireFixture(modal.querySelector<HTMLButtonElement>('[aria-label="Street Racer"]')).getAttribute('aria-pressed')).toBe('true')
  expect(modal.textContent).toContain('Could not save')
  save.click()
  expect(select).toHaveBeenCalledWith('starter:street-racer')
})

it('shows equipped identity independently of the draft selection in the gallery', () => {
  const select = vi.fn()
  const picker = createAvatarPicker([
    { id: 'starter-one', label: 'Racer One', portrait: { starterId: 'starter-one', rarity: 'Common' } },
    { id: 'legend', label: 'Gold Racer', portrait: { car: 'green', rarity: 'Legendary' } },
  ], 'legend', select, false, { equipped: 'starter-one', displayName: 'Julien' })
  const equipped = requireFixture(picker.querySelector<HTMLButtonElement>('[aria-label="Racer One"]'))
  const draft = requireFixture(picker.querySelector<HTMLButtonElement>('[aria-label="Gold Racer"]'))
  const initial = requireFixture(picker.querySelector<HTMLButtonElement>('[aria-label="No avatar"]'))
  expect(picker.classList.contains('avatar-picker-gallery')).toBe(true)
  expect(initial.querySelector('.avatar-picker-empty')?.textContent).toBe('J')
  expect([...picker.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).toEqual(['No avatar', 'Racer One', 'Gold Racer'])
  expect(equipped.dataset.equipped).toBe('true')
  expect(equipped.getAttribute('aria-pressed')).toBe('false')
  expect(draft.getAttribute('aria-pressed')).toBe('true')
  expect(draft.querySelector('.avatar-picker-rarity')?.textContent).toBe('Legendary')
  initial.click()
  expect(select).toHaveBeenLastCalledWith(null)
  expect(equipped.dataset.equipped).toBe('true')
  expect(initial.getAttribute('aria-pressed')).toBe('true')
})
