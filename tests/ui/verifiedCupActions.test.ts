// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { appendVerifiedCupActions } from '@/ui/modals/verifiedCupActions'
import type { OfficialAttempt } from '@/application/race/officialCupTransport'

function fixture(status: OfficialAttempt['status'] | null, remainingRestarts = 3) {
  const frame = { body: document.createElement('div'), footer: document.createElement('div') }
  const attempt: OfficialAttempt | null = status === null ? null : { attemptId: '11111111-1111-4111-8111-111111111111',
    physicsVersion: 'a'.repeat(64), status, roundTimesMs: [], remainingSessions: 10, remainingRestarts, roundRestartRequired: status === 'issued', session: undefined }
  const actions = { enabled: true, rounds: 3, read: vi.fn(async () => attempt), continue: vi.fn(), restart: vi.fn(), abandon: vi.fn() }
  appendVerifiedCupActions(frame, actions)
  const find = (action: string) => frame.footer.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  return { frame, actions, find }
}

it.each([
  [null, true, false, false], ['issued', true, false, true], ['pending', true, false, true],
  ['finalizing', true, false, false], ['complete', false, true, false], ['abandoning', false, true, false],
  ['closed', false, false, false], ['withdrawn', false, false, false],
] as const)('exposes only valid attempt actions for %s', async (status, resume, restart, abandon) => {
  const { find, frame } = fixture(status)
  await vi.waitFor(() => expect(frame.body.textContent).not.toContain('Loading attempt'))
  expect(Boolean(find('prepare-weekly-cup'))).toBe(resume)
  expect(Boolean(find('restart-verified-cup'))).toBe(restart)
  expect(Boolean(find('abandon-verified-cup'))).toBe(abandon)
})

it('requires an explicit in-menu confirmation before abandoning an attempt', async () => {
  const { find, actions } = fixture('issued')
  await vi.waitFor(() => expect(find('abandon-verified-cup')).not.toBeNull())
  find('abandon-verified-cup')?.click()
  expect(actions.abandon).not.toHaveBeenCalled()
  find('cancel-abandon-verified-cup')?.click()
  find('abandon-verified-cup')?.click()
  find('confirm-abandon-verified-cup')?.click()
  expect(actions.abandon).toHaveBeenCalledExactlyOnceWith('11111111-1111-4111-8111-111111111111')
})

it('shows zero remaining restarts and disables a replacement round', async () => {
  const { find, frame } = fixture('issued', 0)
  await vi.waitFor(() => expect(find('prepare-weekly-cup')?.disabled).toBe(true))
  expect(frame.body.textContent).toContain('0/3 restarts remaining')
})
