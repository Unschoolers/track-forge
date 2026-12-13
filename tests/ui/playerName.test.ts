import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { createPlayerNameModal } from '@/ui/modals/playerNameModal'
import type { AppSnapshot } from '@/application/appState'

describe('first-time player name', () => {
  it('requires a valid nickname before continuing and preserves the draft on error', () => {
    const submit = vi.fn()
    const modal = createPlayerNameModal({
      overlay: { type: 'player-name' }, notice: null,
    } as AppSnapshot, submit)
    document.body.replaceChildren(modal)
    expect(modal.querySelector('[data-action="close-dialog"]')).toBeNull()
    const input = requireFixture(modal.querySelector<HTMLInputElement>('#player-name-input'))
    input.value = '<script>'
    modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')?.click()
    expect(submit).not.toHaveBeenCalled()
    expect(input.value).toBe('<script>')
    expect(modal.querySelector('[role="alert"]')?.textContent).toContain('2–24')
    input.value = ' Émile QC '
    modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')?.click()
    expect(submit).toHaveBeenCalledWith(' Émile QC ')
  })
})


it('prefills the existing name in a cancelable rename dialog without changing it on close', () => {
  const submit = vi.fn()
  const close = vi.fn()
  const modal = createPlayerNameModal({
    overlay: { type: 'player-name', returnTo: { type: 'options', returnTo: 'home' } },
    preferences: { displayName: 'Racer QC' }, notice: null,
  } as AppSnapshot, submit, close)
  const input = requireFixture(modal.querySelector<HTMLInputElement>('#player-name-input'))
  expect(input.value).toBe('Racer QC')
  expect(input.placeholder).toBe('Enter your nickname')
  modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
  expect(close).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
  input.value = 'New Racer'
  modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')?.click()
  expect(submit).toHaveBeenCalledWith('New Racer')
})

it('shows a stable Track Forge Player ID without exposing the signed-in Google subject', async () => {
  const { webcrypto } = await import('node:crypto')
  vi.stubGlobal('crypto', webcrypto)
  try {
    const state = {
      overlay: { type: 'player-name', returnTo: { type: 'options', returnTo: 'home' } },
      preferences: { displayName: 'Racer QC' }, notice: null,
    } as AppSnapshot
    const subject = '109876543210123456789'
    const render = (name: string) => createPlayerNameModal({
      ...state, preferences: { ...state.preferences, displayName: name },
    }, vi.fn(), vi.fn(), subject)
    const modal = render('Racer QC')
    const id = () => modal.querySelector<HTMLInputElement>('#trackforge-player-id')
    expect(id()?.readOnly).toBe(true)
    await vi.waitFor(() => expect(id()?.value).toMatch(/^TF-[A-F0-9]{24}$/))
    expect(id()?.value).not.toContain(subject)
    const renamed = render('New Name')
    await vi.waitFor(() => expect(renamed.querySelector<HTMLInputElement>('#trackforge-player-id')?.value).toBe(id()?.value))
  } finally {
    vi.unstubAllGlobals()
  }
})
