// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { GuestLinkConflict } from '@/application/progression/deviceSession'
import type { AccountChoiceComparison } from '@/domain/progression/accountChoice'
import { createSecureAccountModal } from '@/ui/modals/secureAccountModal'
import { requireFixture } from '../fixtures/requireFixture'

const comparison: AccountChoiceComparison = {
  guest: { userId: 'guest_example', xp: 420, cans: 12, legendary: 3, revision: 1 },
  existing: { userId: 'player_example', xp: 200, cans: 25, legendary: 1, revision: 2 },
}
function conflict(value: AccountChoiceComparison): GuestLinkConflict {
  return Object.assign(new GuestLinkConflict(), { comparison: value })
}
function action(modal: HTMLElement, name: string): HTMLButtonElement {
  return requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="secure-account-${name}"]`))
}
afterEach(() => document.body.replaceChildren())

it('compares both profiles, selects higher XP and requires explicit confirmation', async () => {
  const choose = vi.fn(async () => undefined)
  const modal = createSecureAccountModal(async () => { throw conflict(comparison) }, vi.fn(), vi.fn(), undefined, choose)
  document.body.append(modal)
  action(modal, 'link').click()
  await vi.waitFor(() => expect(action(modal, 'confirm').hidden).toBe(false))
  const guest = action(modal, 'choice-guest'), existing = action(modal, 'choice-existing')
  expect(guest.getAttribute('aria-pressed')).toBe('true')
  expect(existing.getAttribute('aria-pressed')).toBe('false')
  expect(guest.textContent).toMatch(/420.*12.*3/)
  expect(existing.textContent).toMatch(/200.*25.*1/)
  expect(modal.querySelectorAll('.account-choice-option')).toHaveLength(2)
  expect(choose).not.toHaveBeenCalled()
  expect(modal.textContent).toContain('Your existing account will be archived and permanently deleted 30 days after confirmation.')
  expect(modal.textContent).toContain('The profiles will not be merged.')
  const cupWarning = 'If your existing account already entered this Cup, you can compete again in the next Cup.'
  expect(modal.textContent).toContain(cupWarning)
  existing.click()
  expect(modal.textContent).not.toContain(cupWarning)
  expect(modal.textContent).toContain('This guest profile will expire after 30 days of inactivity.')
  expect(choose).not.toHaveBeenCalled()
  action(modal, 'confirm').click()
  await vi.waitFor(() => expect(choose).toHaveBeenCalledWith('existing', comparison))
})

it('prefers the existing account on an XP tie and cancellation never submits', async () => {
  const tied = { ...comparison, guest: { ...comparison.guest, xp: comparison.existing.xp } }
  const close = vi.fn(), choose = vi.fn(async () => undefined)
  const modal = createSecureAccountModal(async () => { throw conflict(tied) }, close, vi.fn(), undefined, choose)
  document.body.append(modal)
  action(modal, 'link').click()
  await vi.waitFor(() => expect(action(modal, 'confirm').hidden).toBe(false))
  expect(action(modal, 'choice-existing').getAttribute('aria-pressed')).toBe('true')
  action(modal, 'dismiss').click()
  expect(close).toHaveBeenCalledOnce()
  expect(choose).not.toHaveBeenCalled()
})

it('refreshes stale comparisons and requires another confirmation after a conflict', async () => {
  const updated = { ...comparison, guest: { ...comparison.guest, xp: 10, revision: 3 } }
  let reject: (error: unknown) => void = () => undefined
  const choose = vi.fn().mockImplementationOnce(() => new Promise<void>((_resolve, rejectPromise) => { reject = rejectPromise }))
    .mockResolvedValueOnce(undefined)
  const modal = createSecureAccountModal(async () => { throw conflict(comparison) }, vi.fn(), vi.fn(), undefined, choose)
  document.body.append(modal)
  action(modal, 'link').click()
  await vi.waitFor(() => expect(action(modal, 'confirm').hidden).toBe(false))
  action(modal, 'confirm').click()
  await vi.waitFor(() => expect(choose).toHaveBeenCalledOnce())
  expect([...modal.querySelectorAll('button')].every(control => control.disabled)).toBe(true)
  reject(conflict(updated))
  await vi.waitFor(() => expect(action(modal, 'choice-existing').getAttribute('aria-pressed')).toBe('true'))
  expect(choose).toHaveBeenCalledOnce()
  action(modal, 'confirm').click()
  await vi.waitFor(() => expect(choose).toHaveBeenLastCalledWith('existing', updated))
})

it('retains the choice on a network failure and permits an explicit retry', async () => {
  const choose = vi.fn().mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValueOnce(undefined)
  const modal = createSecureAccountModal(async () => { throw conflict(comparison) }, vi.fn(), undefined, undefined, choose)
  document.body.append(modal)
  action(modal, 'link').click()
  await vi.waitFor(() => expect(action(modal, 'confirm').hidden).toBe(false))
  action(modal, 'confirm').click()
  await vi.waitFor(() => expect(modal.querySelector('[role="status"]')?.textContent).toContain('Could not finish'))
  expect(action(modal, 'choice-guest').disabled).toBe(true)
  expect(action(modal, 'dismiss').textContent).toBe('Close')
  expect(action(modal, 'choice-guest').getAttribute('aria-pressed')).toBe('true')
  expect(modal.textContent).toContain('Your existing account will be archived and permanently deleted 30 days after confirmation.')
  action(modal, 'confirm').click()
  await vi.waitFor(() => expect(choose).toHaveBeenCalledTimes(2))
})

it('does not offer an unverified switch when the server provides no comparison', async () => {
  const switchAccount = vi.fn(async () => undefined), choose = vi.fn(async () => undefined)
  const modal = createSecureAccountModal(async () => { throw new GuestLinkConflict() }, vi.fn(), switchAccount, undefined, choose)
  document.body.append(modal)
  action(modal, 'link').click()
  await vi.waitFor(() => expect(modal.querySelector('[role="status"]')?.textContent).toContain('comparison is unavailable'))
  expect(action(modal, 'switch').hidden).toBe(true)
  expect(action(modal, 'confirm').hidden).toBe(true)
  expect(switchAccount).not.toHaveBeenCalled()
  expect(choose).not.toHaveBeenCalled()
})

it('offers recovery after an uncertain choice without allowing a different selection', async () => {
  const recover = vi.fn(async () => undefined)
  const choose = vi.fn(async () => { throw new Error('Connection lost') })
  const modal = createSecureAccountModal(async () => { throw conflict(comparison) }, vi.fn(), undefined, recover, choose)
  document.body.append(modal)
  action(modal, 'link').click()
  await vi.waitFor(() => expect(action(modal, 'confirm').hidden).toBe(false))
  action(modal, 'confirm').click()
  await vi.waitFor(() => expect(action(modal, 'recover').hidden).toBe(false))
  expect(action(modal, 'choice-existing').disabled).toBe(true)
  expect(action(modal, 'confirm').textContent).toBe('Retry profile choice')
  action(modal, 'recover').click()
  await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce())
})
