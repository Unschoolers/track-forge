// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAvatarPicker } from '@/ui/components/avatarPicker'

describe('avatar picker', () => {
  it('selects an owned portrait and can clear it', () => {
    const select = vi.fn()
    const picker = createAvatarPicker([
      { id: 'starter-one', label: 'Racer One', portrait: { starterId: 'starter-one', rarity: 'Common' } },
    ], null, select)
    const clear = picker.querySelector<HTMLButtonElement>('[aria-label="No avatar"]')!
    const portrait = picker.querySelector<HTMLButtonElement>('[aria-label="Racer One"]')!
    expect(clear.getAttribute('aria-pressed')).toBe('true')
    portrait.click()
    expect(select).toHaveBeenLastCalledWith('starter-one')
    expect(portrait.getAttribute('aria-pressed')).toBe('true')
    expect(clear.getAttribute('aria-pressed')).toBe('false')
    clear.click()
    expect(select).toHaveBeenLastCalledWith(null)
  })
})
