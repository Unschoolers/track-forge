// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { guestNavigationController } from '@/ui/guestNavigation'
import { GuestAccountPrompt } from '@/ui/guestAccountPrompt'

vi.mock('@/ui/menu/menuGlass', () => ({ attachMenuGlass: () => () => undefined }))

afterEach(() => document.body.replaceChildren())

it('blocks restricted actions for guests while retaining Cup viewing and offline behavior', () => {
  const dispatch = vi.fn()
  const prompt = vi.fn()
  let guest = true
  const controller = guestNavigationController({ dispatch } as unknown as UiControllerPort, () => guest, prompt)
  for (const command of [
    { type: 'open-friends' }, { type: 'open-inbox' }, { type: 'open-profile-avatar' },
    { type: 'review-verified-cup', week: 1, revision: 'a', attemptId: null, rival: { kind: 'leader' }, rivalName: 'World leader' },
    { type: 'prepare-weekly-cup', week: 1 }, { type: 'open-track-publication', track: {} },
  ] as const) controller.dispatch(command as Parameters<UiControllerPort['dispatch']>[0])
  expect(prompt).toHaveBeenCalledTimes(6)
  expect(dispatch).not.toHaveBeenCalled()
  controller.dispatch({ type: 'open-cup' })
  controller.dispatch({ type: 'cup-navigate', view: 'weekly' })
  expect(dispatch).toHaveBeenCalledTimes(2)
  guest = false
  controller.dispatch({ type: 'open-profile-avatar' })
  expect(dispatch).toHaveBeenCalledTimes(3)
})

it('opens only one prompt, preserves the underlying screen and restores focus after dismissal', () => {
  const root = document.createElement('div')
  const trigger = document.createElement('button')
  trigger.textContent = 'Avatar'
  root.append(trigger)
  document.body.append(root)
  trigger.focus()
  const prompt = new GuestAccountPrompt()
  const link = vi.fn(async () => undefined)
  prompt.show(root, link)
  prompt.show(root, link)
  expect(root.querySelectorAll('.secure-account-modal')).toHaveLength(1)
  expect(trigger.inert).toBe(true)
  root.querySelector<HTMLButtonElement>('[data-action="secure-account-dismiss"]')?.click()
  expect(root.querySelector('.secure-account-modal')).toBeNull()
  expect(trigger.inert).toBe(false)
  expect(document.activeElement).toBe(trigger)
  expect(link).not.toHaveBeenCalled()
})

it('keeps the prompt visible on link failure and closes on success', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const link = vi.fn().mockRejectedValueOnce(new Error('Try again')).mockResolvedValueOnce(undefined)
  const prompt = new GuestAccountPrompt()
  prompt.show(root, link)
  root.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]')?.click()
  await vi.waitFor(() => expect(root.textContent).toContain('Try again'))
  root.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]')?.click()
  await vi.waitFor(() => expect(root.querySelector('.secure-account-modal')).toBeNull())
})

it('ignores stale link completion after navigation and a new prompt', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  let finish: () => void = () => undefined
  const link = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
  const prompt = new GuestAccountPrompt()
  prompt.show(root, link)
  root.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]')?.click()
  await vi.waitFor(() => expect(link).toHaveBeenCalledOnce())
  prompt.close(false)
  prompt.show(root, async () => undefined)
  finish()
  await Promise.resolve()
  await Promise.resolve()
  expect(prompt.isOpen()).toBe(true)
  expect(root.querySelectorAll('.secure-account-modal')).toHaveLength(1)
  prompt.close(false)
})
