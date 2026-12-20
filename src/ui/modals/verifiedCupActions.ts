import type { Friend } from '@/domain/progression/friends'
import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { createVerifiedCupRivalPicker, cupRivalLabels } from './verifiedCupRivalPicker'
import type { OfficialAttempt } from '@/application/race/officialCupTransport'
import { MAX_VERIFIED_CUP_RESTARTS } from '@/domain/race/weeklyCupConfiguration'
import { button, element } from '@/ui/dom'

interface Actions {
  readonly enabled: boolean
  readonly rounds: number
  readonly read: (() => Promise<OfficialAttempt | null>) | undefined
  readonly continue: (rival?: VerifiedCupRival) => void
  readonly restart: (attemptId: string, rival?: VerifiedCupRival) => void
  readonly listFriends?: (() => Promise<readonly Friend[]>) | undefined
  readonly pinnedRival?: { readonly attemptId: string; readonly kind: VerifiedCupRival['kind'] } | undefined
  readonly abandon: (attemptId: string) => void
}
type Frame = { readonly body: HTMLElement; readonly footer: HTMLElement }

function canAbandon(attempt: OfficialAttempt): boolean {
  return ['issued', 'staged', 'pending'].includes(attempt.status) ||
    (attempt.status === 'ready' && (attempt.roundTimesMs.length > 0 || attempt.roundRestartRequired))
}

function appendContinuation(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt) {
  const racing = attempt.status === 'ready' || attempt.status === 'issued'
  if (!racing && !['pending', 'staged', 'finalizing'].includes(attempt.status)) return
  const restart = attempt.status === 'issued' || (attempt.status === 'ready' && attempt.roundRestartRequired)
  if (racing) status.textContent += rivalResumeNote(actions.pinnedRival, attempt.attemptId)
  const label = racing ? 'Continue Cup' : 'Check verification'
  const control = button(restart ? 'Restart round · uses 1' : label, 'prepare-weekly-cup',
    () => actions.continue(undefined), 'button button-primary')
  control.disabled = restart && attempt.remainingRestarts === 0
  frame.footer.append(control)
}

function appendRivalStart(frame: Frame, status: HTMLElement, actions: Actions, entry: { label: string; action: string }, start: (rival: VerifiedCupRival) => void): void {
  const picker = createVerifiedCupRivalPicker(entry.label, entry.action, start, actions.listFriends)
  status.after(picker.panel)
  frame.footer.append(picker.submit)
}

function rivalResumeNote(pin: Actions['pinnedRival'], attemptId: string): string {
  const kind = pin?.attemptId === attemptId ? pin.kind : 'nearest'
  return ` · Rival ghost: ${cupRivalLabels[kind]}`
}

function renderActions(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt | null): void {
  frame.footer.replaceChildren()
  if (!attempt) {
    status.textContent = `Ready to race. · ${MAX_VERIFIED_CUP_RESTARTS} restarts remaining`
    appendRivalStart(frame, status, actions, { label: 'Race Cup', action: 'prepare-weekly-cup' }, actions.continue)
    return
  }
  status.textContent = `${attempt.roundTimesMs.length}/${actions.rounds} rounds verified · ${attempt.remainingRestarts}/${MAX_VERIFIED_CUP_RESTARTS} restarts remaining`
  appendContinuation(frame, status, actions, attempt)
  if (attempt.status === 'complete' || attempt.status === 'abandoning') {
    if (attempt.remainingRestarts > 0 && attempt.remainingSessions >= actions.rounds)
      appendRivalStart(frame, status, actions, { label: 'Race again · uses 1', action: 'restart-verified-cup' }, rival => actions.restart(attempt.attemptId, rival))
    else status.textContent += attempt.remainingRestarts === 0 ? ' · No restarts left.' : ' · Session quota reached.'
  }
  if (canAbandon(attempt)) {
    frame.footer.append(button('Abandon attempt', 'abandon-verified-cup', () => confirmAbandon(frame, status, actions, attempt), 'tf-menu-action'))
  }
  if (attempt.status === 'closed' || attempt.status === 'withdrawn') status.textContent += ' · Attempt closed.'
}

function confirmAbandon(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt): void {
  status.textContent = 'Abandon the unfinished attempt? Your published personal best will be kept.'
  frame.footer.replaceChildren(
    button('Keep attempt', 'cancel-abandon-verified-cup', () => renderActions(frame, status, actions, attempt), 'button button-primary'),
    button('Abandon attempt', 'confirm-abandon-verified-cup', () => actions.abandon(attempt.attemptId), 'button button-danger'),
  )
}

export function appendVerifiedCupActions(frame: Frame, actions: Actions): void {
  const status = element('p', 'cup-format-note', 'Loading attempt…')
  if (!actions.enabled) status.textContent = 'Connect your account or wait for the current Cup operation.'
  else if (!actions.read) status.textContent = 'Verified Cup unavailable on this client.'
  status.setAttribute('role', 'status')
  frame.body.prepend(status)
  if (!actions.enabled || !actions.read) return
  const read = actions.read
  async function load(): Promise<void> {
    frame.footer.replaceChildren()
    status.textContent = 'Loading attempt…'
    try {
      renderActions(frame, status, actions, await read())
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Verified Cup unavailable.'
      frame.footer.append(button('Retry', 'retry-verified-cup-status', () => { void load() }, 'tf-menu-action'))
    }
  }
  void load()
}
