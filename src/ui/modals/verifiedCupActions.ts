import type { Friend } from '@/domain/progression/friends'
import { DEFAULT_VERIFIED_CUP_RIVAL, type VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { createVerifiedCupRivalPicker, cupRivalLabels } from './verifiedCupRivalPicker'
import type { OfficialAttempt } from '@/application/race/officialCupTransport'
import { MAX_VERIFIED_CUP_RESTARTS, MAX_VERIFIED_CUP_STARTS } from '@/domain/race/weeklyCupConfiguration'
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
  const control = button(restart ? `Retry round · ${attempt.remainingRestarts} left` : label, 'prepare-weekly-cup',
    () => actions.continue(undefined), 'button button-primary')
  control.disabled = restart && attempt.remainingRestarts === 0
  frame.footer.append(control)
}

function appendRivalStart(frame: Frame, status: HTMLElement, actions: Actions, entry: { label: string; action: string }, start: (rival: VerifiedCupRival) => void): void {
  const picker = createVerifiedCupRivalPicker(entry.label, entry.action, start, actions.listFriends)
  status.before(picker.panel)
  frame.footer.append(picker.submit)
}

function rivalResumeNote(pin: Actions['pinnedRival'], attemptId: string): string {
  const kind = pin?.attemptId === attemptId ? pin.kind : DEFAULT_VERIFIED_CUP_RIVAL.kind
  return ` · Rival ghost: ${cupRivalLabels[kind]}`
}

function appendReplay(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt): void {
  const run = MAX_VERIFIED_CUP_STARTS - attempt.remainingStarts
  const result = attempt.status === 'complete' ? 'complete' : 'abandoned'
  status.textContent = `Run ${run} of ${MAX_VERIFIED_CUP_STARTS} ${result}.`
  if (attempt.remainingStarts === 0) {
    status.textContent += ' No Cup starts left.'
    return
  }
  status.textContent += ` ${MAX_VERIFIED_CUP_RESTARTS} retries per run.`
  const label = `Race again · Run ${run + 1} of ${MAX_VERIFIED_CUP_STARTS}`
  appendRivalStart(frame, status, actions, { label, action: 'restart-verified-cup' }, rival => actions.restart(attempt.attemptId, rival))
}

function updateStarts(status: HTMLElement, attempt: OfficialAttempt | null): void {
  if (attempt && attempt.status !== 'complete' && attempt.status !== 'abandoning') return
  const remaining = attempt?.remainingStarts ?? MAX_VERIFIED_CUP_STARTS
  if (remaining === 0) return
  status.classList.add('visually-hidden')
  const meter = element('span', 'cup-starts', `${remaining} ${remaining === 1 ? 'start' : 'starts'} left`)
  for (let index = 0; index < MAX_VERIFIED_CUP_STARTS; index++) {
    meter.append(element('span', index < remaining ? 'start-available' : 'start-used'))
  }
  status.parentElement?.append(meter)
}

function renderActions(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt | null): void {
  frame.footer.replaceChildren()
  updateStarts(status, attempt)
  if (!attempt) {
    status.textContent = `${MAX_VERIFIED_CUP_STARTS} Cup starts · ${MAX_VERIFIED_CUP_RESTARTS} retries per run, shared across all rounds.`
    const label = 'Start Cup'
    appendRivalStart(frame, status, actions, { label, action: 'prepare-weekly-cup' }, actions.continue)
    return
  }
  if (attempt.status === 'complete' || attempt.status === 'abandoning') {
    appendReplay(frame, status, actions, attempt)
    return
  }
  const run = MAX_VERIFIED_CUP_STARTS - attempt.remainingStarts
  status.textContent = `Run ${run} of ${MAX_VERIFIED_CUP_STARTS} · ${attempt.roundTimesMs.length}/${actions.rounds} rounds verified · ${attempt.remainingRestarts}/${MAX_VERIFIED_CUP_RESTARTS} retries left this run`
  appendContinuation(frame, status, actions, attempt)
  if (canAbandon(attempt)) {
    frame.footer.append(button('Abandon attempt', 'abandon-verified-cup', () => confirmAbandon(frame, status, actions, attempt), 'tf-menu-action'))
  }
  if (attempt.status === 'closed' || attempt.status === 'withdrawn') status.textContent += ' · Attempt closed.'
}

function confirmAbandon(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt): void {
  const warning = attempt.remainingStarts === 0 ? 'Abandon your last run? You won’t be able to race this Cup again.' :
    'Abandon this run? You won’t get this start back.'
  status.textContent = `${warning} Your published best will be kept.`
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
  const toggle = frame.body.querySelector('.prep-ghost')
  if (toggle) toggle.before(status)
  else frame.body.append(status)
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
