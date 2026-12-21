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
    input.value = ' ＷheeLigAns '
    modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')?.click()
    expect(submit).not.toHaveBeenCalled()
    expect(modal.querySelector('[role="alert"]')?.textContent).toContain('reserved')
    input.value = ' Émile QC '
    modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')?.click()
    expect(submit).toHaveBeenCalledWith(' Émile QC ', null)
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

it('lets existing players keep their name when only its capitalization changes', () => {
  const submit = vi.fn()
  const modal = createPlayerNameModal({
    overlay: { type: 'player-name', returnTo: { type: 'options', returnTo: 'home' } },
    preferences: { displayName: 'Wheeligans' }, notice: null,
  } as AppSnapshot, submit)
  const input = requireFixture(modal.querySelector<HTMLInputElement>('#player-name-input'))
  input.value = 'WHEELIGANS'
  modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')?.click()
  expect(submit).toHaveBeenCalledWith('WHEELIGANS')
})

it('shows a stable Wheeligans Player ID without exposing the signed-in Google subject', async () => {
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
    }, vi.fn(), vi.fn(), { accountId: subject })
    const modal = render('Racer QC')
    const id = () => modal.querySelector<HTMLInputElement>('#trackforge-player-id')
    expect(modal.querySelector('label[for="trackforge-player-id"]')?.textContent).toBe('Wheeligans Player ID')
    expect(id()?.readOnly).toBe(true)
    await vi.waitFor(() => expect(id()?.value).toMatch(/^TF-[A-F0-9]{24}$/))
    expect(id()?.value).not.toContain(subject)
    const renamed = render('New Name')
    await vi.waitFor(() => expect(renamed.querySelector<HTMLInputElement>('#trackforge-player-id')?.value).toBe(id()?.value))
  } finally {
    vi.unstubAllGlobals()
  }
})

it('preserves the selected starter during a name retry', () => {
  const submit = vi.fn()
  const modal = createPlayerNameModal({
    overlay: { type: 'player-name', draft: 'Racer', avatarDraft: 'starter:street-racer' },
    preferences: {}, notice: 'Try again',
  } as AppSnapshot, submit)
  const choice = requireFixture(modal.querySelector<HTMLButtonElement>('[aria-label="Street Racer"]'))
  expect(choice.getAttribute('aria-pressed')).toBe('true')
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')).click()
  expect(submit).toHaveBeenCalledWith('Racer', 'starter:street-racer')
})

it('submits the chosen starter during onboarding', () => {
  const submit = vi.fn()
  const modal = createPlayerNameModal({ overlay: { type: 'player-name' }, preferences: {}, notice: null } as AppSnapshot, submit)
  requireFixture(modal.querySelector<HTMLInputElement>('#player-name-input')).value = 'Racer'
  requireFixture(modal.querySelector<HTMLButtonElement>('[aria-label="Street Racer"]')).click()
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')).click()
  expect(submit).toHaveBeenCalledWith('Racer', 'starter:street-racer')
})

it('keeps guest onboarding to a name without a portrait choice', () => {
  const submit = vi.fn()
  const modal = createPlayerNameModal({ overlay: { type: 'player-name' }, preferences: {}, notice: null } as AppSnapshot,
    submit, undefined, { guest: true })
  expect(modal.querySelector('[aria-label="Street Racer"]')).toBeNull()
  requireFixture(modal.querySelector<HTMLInputElement>('#player-name-input')).value = 'Racer'
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="confirm-player-name"]')).click()
  expect(submit).toHaveBeenCalledWith('Racer')
})

it('offers Play online during first-run naming without requiring a local name', () => {
  const submit = vi.fn()
  const playOnline = vi.fn()
  const state = {
    overlay: { type: 'player-name' }, preferences: {}, notice: null,
  } as AppSnapshot
  const options = { playOnline }
  const modal = createPlayerNameModal(state, submit, undefined, options)
  expect(playOnline).not.toHaveBeenCalled()
  const online = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="player-name-play-online"]'))
  expect(modal.querySelector('.modal-body')?.firstElementChild).toBe(online)
  expect(modal.querySelector('.modal-header')?.textContent).toMatch(/email.*new tab/i)
  online.click()
  expect(playOnline).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
  expect(modal.querySelector('[data-action="confirm-player-name"]')).not.toBeNull()
  const rename = createPlayerNameModal({
    ...state, overlay: { type: 'player-name', returnTo: { type: 'options', returnTo: 'home' } },
  }, submit, undefined, options)
  expect(rename.querySelector('[data-action="player-name-play-online"]')).toBeNull()
})
