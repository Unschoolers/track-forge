// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createCupPracticeResults } from '@/ui/modals/cupPracticeModal'
import type { AppSnapshot } from '@/application/appState'
import type { RaceResult } from '@/application/race/raceSession'
import { appendVerifiedCupActions } from '@/ui/modals/verifiedCupActions'
import type { OfficialAttempt } from '@/application/race/officialCupTransport'

type Actions = Parameters<typeof appendVerifiedCupActions>[1]
function fixture(status: OfficialAttempt['status'] | null, remainingRestarts = 5, listFriends?: Actions['listFriends'], pinnedRival?: Actions['pinnedRival'], remainingStarts = 9) {
  const frame = { body: document.createElement('div'), footer: document.createElement('div') }
  const attempt: OfficialAttempt | null = status === null ? null : { attemptId: '11111111-1111-4111-8111-111111111111',
    physicsVersion: 'a'.repeat(64), status, roundTimesMs: [], remainingStarts, remainingRestarts, roundRestartRequired: status === 'issued', session: undefined }
  const actions = { enabled: true, rounds: 3, read: vi.fn(async () => attempt), prepare: vi.fn(), continue: vi.fn(), restart: vi.fn(), abandon: vi.fn(), listFriends, pinnedRival }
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
  expect(frame.body.textContent).toContain('0/5 retries left this run')
})

it('disables pause restart at zero without preventing resume', () => {
  const restart = vi.fn()
  const modal = createPauseModal({ resume: vi.fn(), restart, options: vi.fn(), abandon: vi.fn(),
    cupRestart: { remaining: 0, busy: false } })
  const control = modal.querySelector<HTMLButtonElement>('[data-action="restart-race"]')
  expect(modal.textContent).toContain('shared across all rounds of this run')
  expect(control?.textContent).toContain('0 left')
  expect(control?.disabled).toBe(true)
  control?.click()
  expect(restart).not.toHaveBeenCalled()
  expect(modal.querySelector<HTMLButtonElement>('[data-action="resume-race"]')?.disabled).toBe(false)
})

function finishScreen(overrides: Partial<NonNullable<AppSnapshot['cupPractice']>> = {}) {
  const cupPractice = { title: 'Winter Cup', round: 2, totalRounds: 3, certifying: true, competitive: true,
    remainingRestarts: 2, status: 'ready', ...overrides } as const
  return renderFinishScreen(cupPractice)
}

function renderFinishScreen(cupPractice: NonNullable<AppSnapshot['cupPractice']>) {
  const actions = { retry: vi.fn(), next: vi.fn(), exit: vi.fn() }
  const modal = createCupPracticeResults({ cupPractice, notice: null }, { trackName: 'Winding Sands', playerTime: 11 }, actions)
  const find = (action: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  return { modal, actions, find }
}

it.each([5, 4, 3, 2, 1, 0])('shows %s available track restarts without spending a Cup start', left => {
  const { modal, actions, find } = finishScreen({ remainingRestarts: left })
  expect(modal.querySelector('.modal-header h2')?.textContent).toBe('Winding Sands')
  expect(modal.querySelector('.race-finish-hero strong')?.textContent).toBe('00:11.000')
  expect(modal.textContent).toContain('Provisional')
  expect(modal.textContent).toContain('Track 2 of 3')
  const restart = find('retry-cup-practice')
  expect(restart?.textContent).toContain('Restart this track')
  expect(restart?.textContent).toContain(`${left || 'No'} restart${left === 1 ? '' : 's'} left in this Cup run`)
  expect(restart?.querySelectorAll('.cup-restart-meter i')).toHaveLength(5)
  expect(restart?.querySelectorAll('.cup-restart-meter .available')).toHaveLength(left)
  expect(restart?.disabled).toBe(left === 0)
  expect(find('restart-verified-cup')).toBeNull()
  expect(find('next-cup-practice')?.textContent).toBe('Keep time & continue')
  expect(modal.querySelector('.modal-footer .tf-menu-action--primary')?.getAttribute('data-action')).toBe('next-cup-practice')
  find('next-cup-practice')?.click()
  expect(actions.next).toHaveBeenCalledOnce()
  expect(actions.retry).not.toHaveBeenCalled()
})

it('requires confirmation to discard a track time and lets the player cancel or go back', () => {
  const { modal, actions, find } = finishScreen()
  find('retry-cup-practice')?.click()
  expect(modal.textContent).toContain('Discard this time and use 1 restart?')
  expect(modal.textContent).toContain('Earlier times stay saved.')
  expect(modal.textContent).toContain('1 restart left')
  expect(find('next-cup-practice')).toBeNull()
  find('cancel-cup-finish')?.click()
  expect(find('next-cup-practice')).not.toBeNull()
  find('retry-cup-practice')?.click()
  find('close-dialog')?.click()
  expect(actions.retry).not.toHaveBeenCalled()
  find('retry-cup-practice')?.click()
  find('confirm-restart-track')?.click()
  expect(actions.retry).toHaveBeenCalledOnce()
  expect(actions.next).not.toHaveBeenCalled()
  expect(actions.exit).not.toHaveBeenCalled()
})

it('warns before leaving the final track with no restarts left', () => {
  const { modal, actions, find } = finishScreen({ round: 3, remainingRestarts: 0 })
  expect(find('next-cup-practice')?.textContent).toBe('Keep time & finish')
  find('close-dialog')?.click()
  expect(actions.exit).not.toHaveBeenCalled()
  expect(modal.textContent).toContain('no restarts left')
  find('confirm-leave-track')?.click()
  expect(actions.exit).toHaveBeenCalledOnce()
  expect(actions.retry).not.toHaveBeenCalled()
})

it.each(['accepted', 'unconfirmed'] as const)('offers a free check for an %s submission, never a restart', proofState => {
  const { actions, find } = finishScreen({ proofState })
  expect(find('retry-cup-practice')).toBeNull()
  expect(find('next-cup-practice')?.textContent).toBe('Check time again')
  find('next-cup-practice')?.click()
  expect(actions.next).toHaveBeenCalledOnce()
  expect(actions.retry).not.toHaveBeenCalled()
})

it('shows the verified time and remaining balance while loading the next track, with Done only at the end', () => {
  const verified = { status: 'complete', verifiedTimeMicros: 10_000_000 } as const
  const { modal, find } = finishScreen(verified)
  expect(modal.textContent).not.toContain('Provisional')
  expect(modal.textContent).toContain('00:10.000')
  expect(modal.textContent).toContain('2 restarts left in this Cup run')
  expect(find('retry-cup-practice')).toBeNull()
  expect(find('next-cup-practice')).toBeNull()
  const final = finishScreen({ ...verified, round: 3 })
  expect(final.find('exit-cup-practice')?.textContent).toBe('Done')
  final.find('exit-cup-practice')?.click()
  expect(final.actions.next).toHaveBeenCalledOnce()
})

it('distinguishes private verification retry from a new race and never claims uncertain acceptance', () => {
  const practice = { title: 'Cup', round: 1, totalRounds: 2, certifying: true, status: 'ready' } as const
  const result = { trackName: 'Track', playerTime: 11 } as unknown as RaceResult
  const actions = { retry: vi.fn(), next: vi.fn(), exit: vi.fn() }
  const render = (proofState?: 'accepted' | 'unconfirmed') => createCupPracticeResults({
    cupPractice: { ...practice, ...(proofState ? { proofState } : {}) }, notice: null,
  } as unknown as AppSnapshot, result, actions)
  expect(render().textContent).toContain('Verify round')
  const uncertain = render('unconfirmed')
  expect(uncertain.textContent).toContain('Proof acceptance not confirmed')
  expect(uncertain.textContent).not.toContain('Save and exit')
  const accepted = render('accepted')
  expect(accepted.textContent).toContain('Retry verification')
  expect(accepted.textContent).toContain('Save and exit')
  expect(accepted.querySelector('[data-action="retry-cup-practice"]')).toBeNull()
})

it.each([
  [true, 2, 'next-cup-practice', 'Next round', 'next'],
  [true, 3, 'exit-cup-practice', 'Done', 'next'],
  [false, 3, 'exit-cup-practice', 'Done', 'exit'],
] as const)('keeps the completion action for private certification %s on round %s', (certifying, round, action, label, callback) => {
  const { actions, modal, find } = renderFinishScreen({
    title: 'Winter Cup', totalRounds: 3, round, status: 'complete', ...(certifying ? { certifying: true } : {}),
  })
  const primary = modal.querySelector('.modal-footer .tf-menu-action--primary')
  expect(primary).toBe(find(action))
  expect(primary?.textContent).toBe(label)
  find(action)?.click()
  expect(actions[callback]).toHaveBeenCalledOnce()
})

it('defaults to the world leader and does not load friends until selected', async () => {
  const listFriends = vi.fn(async () => [])
  const { frame, find, actions } = fixture(null, 3, listFriends)
  await vi.waitFor(() => expect(find('prepare-weekly-cup')?.textContent).toBe('Prepare'))
  const caption = frame.footer.querySelector('.cup-race-caption')
  expect(caption?.textContent).toBe('10 of 10 runs remaining')
  expect(find('prepare-weekly-cup')?.nextElementSibling).toBe(caption)
  const status = frame.body.querySelector('[role="status"].visually-hidden')
  expect(status?.textContent).toContain('5 retries per run, shared across all rounds.')
  expect(find('prepare-weekly-cup')?.getAttribute('aria-describedby')).toBe(`${caption?.id} ${status?.id}`)
  expect(frame.footer.dataset.exhausted).toBeUndefined()
  find('prepare-weekly-cup')?.click()
  expect(actions.continue).not.toHaveBeenCalled()
  expect(actions.prepare).toHaveBeenCalledExactlyOnceWith(null, { rival: { kind: 'leader' }, rivalName: 'World leader' })
  expect(listFriends).not.toHaveBeenCalled()
})

it('lets players select only an accepted friend by opaque relationship ID', async () => {
  const accepted = '11111111-1111-4111-8111-111111111111'
  const { frame, find, actions } = fixture(null, 3, async () => [
    { id: accepted, name: 'Racer', state: 'accepted' },
    { id: '22222222-2222-4222-8222-222222222222', name: 'Pending racer', state: 'incoming' },
  ])
  const control = (action: string) => frame.body.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  await vi.waitFor(() => expect(control('change-cup-rival')).not.toBeNull())
  control('change-cup-rival')?.click()
  control('cup-rival-friend')?.click()
  expect(find('prepare-weekly-cup')?.disabled).toBe(true)
  await vi.waitFor(() => expect(control(`cup-rival-friend-${accepted}`)).not.toBeNull())
  expect(frame.body.textContent).not.toContain('Pending racer')
  control(`cup-rival-friend-${accepted}`)?.click()
  expect(control('change-cup-rival')?.getAttribute('aria-expanded')).toBe('false')
  find('prepare-weekly-cup')?.click()
  expect(actions.continue).not.toHaveBeenCalled()
  expect(actions.prepare).toHaveBeenCalledExactlyOnceWith(null, { rival: { kind: 'friend', friendId: accepted }, rivalName: 'Racer' })
})

it('does not offer to replace a rival while continuing an issued attempt', async () => {
  const { frame, find, actions } = fixture('issued', 3, async () => [])
  await vi.waitFor(() => expect(find('prepare-weekly-cup')).not.toBeNull())
  expect(frame.body.querySelector('[data-action="change-cup-rival"]')).toBeNull()
  expect(frame.body.textContent).toContain('Rival ghost: World leader')
  find('prepare-weekly-cup')?.click()
  expect(actions.continue).toHaveBeenCalledExactlyOnceWith(undefined)
})

it.each([
  ['11111111-1111-4111-8111-111111111111', 'Personal best'],
  ['22222222-2222-4222-8222-222222222222', 'World leader'],
] as const)('shows the pinned opponent only for its own attempt %s', async (attemptId, label) => {
  const { frame, find } = fixture('ready', 3, undefined, { attemptId, kind: 'personal' })
  await vi.waitFor(() => expect(find('prepare-weekly-cup')?.textContent).toContain('Continue Cup'))
  expect(frame.body.textContent).toContain(`Rival ghost: ${label}`)
  expect(frame.body.querySelector('[data-action="change-cup-rival"]')).toBeNull()
})

it('keeps a changed rival selection when the earlier friends request fails', async () => {
  let fail: (reason: Error) => void = () => { throw new Error('Missing pending request.') }
  const friends = new Promise<never>((_resolve, reject) => { fail = reject })
  const { frame, find, actions } = fixture('complete', 3, () => friends)
  const control = (action: string) => frame.body.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  await vi.waitFor(() => expect(find('restart-verified-cup')).not.toBeNull())
  control('change-cup-rival')?.click()
  control('cup-rival-friend')?.click()
  expect(find('restart-verified-cup')?.disabled).toBe(true)
  control('cup-rival-leader')?.click()
  fail(new Error('Friends unavailable'))
  await vi.waitFor(() => expect(frame.body.textContent).toContain('Friends unavailable'))
  expect(control('retry-cup-rival-friends')?.closest('[hidden]')).not.toBeNull()
  find('restart-verified-cup')?.click()
  expect(actions.restart).not.toHaveBeenCalled()
  expect(actions.prepare).toHaveBeenCalledExactlyOnceWith('11111111-1111-4111-8111-111111111111',
    { rival: { kind: 'leader' }, rivalName: 'World leader' })
})

it.each(['complete', 'abandoning'] as const)('offers a fresh run after all retries are spent (%s)', async status => {
  const { frame, find, actions } = fixture(status, 0)
  await vi.waitFor(() => expect(find('restart-verified-cup')?.textContent).toBe('Prepare'))
  expect(find('restart-verified-cup')?.nextElementSibling?.textContent).toBe('9 of 10 runs remaining')
  expect(frame.body.textContent).toContain('Run 2 of 10 is next.')
  expect(frame.body.textContent).toContain('5 retries per run')
  expect(frame.body.textContent).not.toContain('0/5 retries')
  find('restart-verified-cup')?.click()
  expect(actions.restart).not.toHaveBeenCalled()
  expect(actions.prepare).toHaveBeenCalledExactlyOnceWith('11111111-1111-4111-8111-111111111111',
    { rival: { kind: 'leader' }, rivalName: 'World leader' })
})

it.each([
  ['complete', 'Run 10 of 10 complete.'], ['abandoning', 'Run 10 of 10 abandoned.'],
] as const)('does not offer an eleventh run even with retries unused (%s)', async (status, runStatus) => {
  const { frame, find, actions } = fixture(status, 3, undefined, undefined, 0)
  await vi.waitFor(() => expect(find('cup-race-locked')?.disabled).toBe(true))
  const control = find('cup-race-locked')
  const caption = frame.footer.querySelector('.cup-race-caption')
  const announcement = frame.body.querySelector('[role="status"].visually-hidden')
  expect(control?.textContent).toBe('Race')
  expect(control?.classList.contains('cup-race-locked')).toBe(true)
  expect(control?.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  expect(control?.nextElementSibling).toBe(caption)
  expect(caption?.textContent).toBe('You’ve used all 10 Cup runs.')
  expect(announcement?.textContent).toBe(runStatus)
  expect(control?.getAttribute('aria-describedby')).toBe(`${caption?.id} ${announcement?.id}`)
  expect(frame.footer.dataset.exhausted).toBe('true')
  expect(find('prepare-weekly-cup')).toBeNull()
  expect(find('restart-verified-cup')).toBeNull()
  expect(frame.body.querySelector('[data-action="change-cup-rival"]')).toBeNull()
  control?.click()
  expect(actions.continue).not.toHaveBeenCalled()
  expect(actions.restart).not.toHaveBeenCalled()
})

it('allows retries on run ten and warns before abandoning the last run', async () => {
  const { frame, find } = fixture('issued', 1, undefined, undefined, 0)
  await vi.waitFor(() => expect(find('prepare-weekly-cup')?.textContent).toBe('Retry round · 1 left'))
  expect(find('prepare-weekly-cup')?.disabled).toBe(false)
  expect(frame.footer.dataset.exhausted).toBeUndefined()
  expect(find('cup-race-locked')).toBeNull()
  expect(frame.body.textContent).toContain('Run 10 of 10')
  find('abandon-verified-cup')?.click()
  expect(frame.body.textContent).toContain('last run')
})

it('allows the next round on the last run even when all retries are spent', async () => {
  const { find } = fixture('ready', 0, undefined, undefined, 0)
  await vi.waitFor(() => expect(find('prepare-weekly-cup')?.textContent).toBe('Continue Cup'))
  expect(find('prepare-weekly-cup')?.disabled).toBe(false)
  expect(find('prepare-weekly-cup')?.nextElementSibling?.textContent).toBe('Round 1 of 3')
})

it('retries an unavailable attempt without issuing a race or duplicating the picker', async () => {
  const frame = { body: document.createElement('div'), footer: document.createElement('div') }
  const read = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(null)
  const actions = { enabled: true, rounds: 3, read, prepare: vi.fn(), continue: vi.fn(), restart: vi.fn(), abandon: vi.fn() }
  appendVerifiedCupActions(frame, actions)
  await vi.waitFor(() => expect(frame.body.textContent).toContain('Offline'))
  expect(frame.body.querySelector('[data-action="change-cup-rival"]')).toBeNull()
  frame.footer.querySelector<HTMLButtonElement>('[data-action="retry-verified-cup-status"]')?.click()
  await vi.waitFor(() => expect(frame.body.querySelectorAll('[data-action="change-cup-rival"]')).toHaveLength(1))
  expect(frame.footer.querySelector('[data-action="retry-verified-cup-status"]')).toBeNull()
  expect(read).toHaveBeenCalledTimes(2)
  expect(actions.continue).not.toHaveBeenCalled()
  expect(actions.restart).not.toHaveBeenCalled()
})

it('shows the current rival compactly and allows changing or canceling a choice', async () => {
  const { frame, find, actions } = fixture(null)
  const control = (action: string) => frame.body.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  await vi.waitFor(() => expect(control('change-cup-rival')).not.toBeNull())
  expect(frame.body.querySelector('.cup-rival-current')?.textContent).toBe('World leader')
  expect(control('change-cup-rival')?.getAttribute('aria-expanded')).toBe('false')
  control('change-cup-rival')?.click()
  control('cup-rival-personal')?.click()
  expect(frame.body.querySelector('.cup-rival-current')?.textContent).toBe('Personal best')
  control('change-cup-rival')?.click()
  control('change-cup-rival')?.click()
  find('prepare-weekly-cup')?.click()
  expect(actions.continue).not.toHaveBeenCalled()
  expect(actions.prepare).toHaveBeenCalledExactlyOnceWith(null, { rival: { kind: 'personal' }, rivalName: 'Personal best' })
})

it.each(['complete', 'abandoning', 'issued'] as const)('checks the reviewed attempt before replaying (%s)', async status => {
  const { actions } = fixture(status)
  const frame = { body: document.createElement('div'), footer: document.createElement('div') }
  const attemptId = '11111111-1111-4111-8111-111111111111'
  appendVerifiedCupActions(frame, { ...actions, preparation: {
    owner: 'owner', epoch: 1, week: 1, revision: 'a'.repeat(64), attemptId, rival: { kind: 'personal' }, rivalName: 'Personal best',
  } })
  await vi.waitFor(() => expect(frame.body.textContent).not.toContain('Loading'))
  const start = frame.footer.querySelector<HTMLButtonElement>('[data-action="start-verified-cup"]')
  if (status === 'issued') {
    expect(start).toBeNull()
    expect(frame.body.textContent).toContain('This run changed')
    return
  }
  expect(actions.restart).not.toHaveBeenCalled()
  start?.click()
  expect(actions.restart).toHaveBeenCalledExactlyOnceWith(attemptId, { kind: 'personal' })
})
