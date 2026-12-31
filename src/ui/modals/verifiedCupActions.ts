import type { CupRivalChoice, WeeklyCupPreparation } from '@/application/appState'
import type { Friend } from '@/domain/progression/friends'
import { DEFAULT_VERIFIED_CUP_RIVAL, type VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { createVerifiedCupRivalPicker, cupRivalLabels } from './verifiedCupRivalPicker'
import { playerTuningLabel } from '@/domain/race/playerTuning'
import { finishedOfficialCupRun, type OfficialAttempt } from '@/application/race/officialCupTransport'
import { MAX_VERIFIED_CUP_RESTARTS, MAX_VERIFIED_CUP_STARTS } from '@/domain/race/weeklyCupConfiguration'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { button, element } from '@/ui/dom'

interface Actions {
  readonly enabled: boolean
  readonly mixed?: boolean
  readonly rounds: number
  readonly read: (() => Promise<OfficialAttempt | null>) | undefined
  readonly continue: (rival?: VerifiedCupRival) => void
  readonly restart: (attemptId: string, rival?: VerifiedCupRival) => void
  readonly listFriends?: (() => Promise<readonly Friend[]>) | undefined
  readonly rivalSelected?: (choice: CupRivalChoice) => void
  readonly prepare: (attemptId: string | null, choice: CupRivalChoice) => void
  readonly preparation?: WeeklyCupPreparation | undefined
  readonly pinnedRival?: { readonly attemptId: string; readonly kind: VerifiedCupRival['kind'] } | undefined
  readonly abandon: (attemptId: string) => void
}
type Frame = { readonly body: HTMLElement; readonly footer: HTMLElement }

function canAbandon(attempt: OfficialAttempt): boolean {
  return ['issued', 'staged', 'pending'].includes(attempt.status) ||
    (attempt.status === 'ready' && (attempt.roundTimesMs.length > 0 || attempt.roundRestartRequired))
}

function appendContinuationStatus(status: HTMLElement, actions: Actions, attempt: OfficialAttempt, racing: boolean): void {
  if (racing && !actions.mixed) status.textContent += rivalResumeNote(actions.pinnedRival, attempt.attemptId)
  if (attempt.playerTuning) status.append(element('small', 'cup-format-note', ` · Locked: ${playerTuningLabel(attempt.playerTuning)}`))
}

function appendContinuation(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt) {
  const racing = attempt.status === 'ready' || attempt.status === 'issued'
  if (!racing && !['pending', 'staged', 'finalizing'].includes(attempt.status)) return
  const restart = attempt.status === 'issued' || (attempt.status === 'ready' && attempt.roundRestartRequired)
  appendContinuationStatus(status, actions, attempt, racing)
  const label = racing ? 'Continue Cup' : 'Check verification'
  const control = button(restart ? `Retry round · ${attempt.remainingRestarts} left` : label, 'prepare-weekly-cup',
    () => actions.continue(undefined), 'button button-primary')
  control.disabled = restart && attempt.remainingRestarts === 0
  if (racing && !restart) {
    const next = Math.min(attempt.roundTimesMs.length + 1, actions.rounds)
    appendRaceControl(frame, status, control, `Round ${next} of ${actions.rounds}`)
  } else frame.footer.append(control)
}

function appendRaceControl(frame: Frame, status: HTMLElement, control: HTMLButtonElement, captionText: string): void {
  const caption = element('p', 'cup-race-caption', captionText)
  caption.id = 'cup-race-caption'
  control.setAttribute('aria-describedby', `${caption.id} ${status.id}`)
  frame.footer.append(control, caption)
}

function appendRivalStart(frame: Frame, status: HTMLElement, actions: Actions, entry: { action: string; remaining: number; attemptId: string | null }, start: (rival: VerifiedCupRival) => void): void {
  const review = actions.preparation
  if (actions.mixed) {
    const submit = button(review ? 'Start Cup' : 'Prepare', review ? 'start-verified-cup' : entry.action, () => {
      if (review) start(DEFAULT_VERIFIED_CUP_RIVAL)
      else actions.prepare(entry.attemptId, { rival: DEFAULT_VERIFIED_CUP_RIVAL, rivalName: 'Solo' })
    }, 'tf-menu-action tf-menu-action--primary')
    appendRaceControl(frame, status, submit, `${entry.remaining} of ${MAX_VERIFIED_CUP_STARTS} runs remaining`)
    return
  }
  const picker = createVerifiedCupRivalPicker(review ? 'Start Cup' : 'Prepare', review ? 'start-verified-cup' : entry.action,
    choice => {
      if (review) start(choice.rival)
      else actions.prepare(entry.attemptId, choice)
    }, { initial: review, listFriends: actions.listFriends, onSelect: actions.rivalSelected })
  status.classList.add('visually-hidden')
  status.before(picker.panel)
  appendRaceControl(frame, status, picker.submit, `${entry.remaining} of ${MAX_VERIFIED_CUP_STARTS} runs remaining`)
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
    const control = button('Race', 'cup-race-locked', () => undefined, 'button cup-race-locked')
    control.disabled = true
    control.prepend(createRaceIcon('lock', 'cup-race-lock-icon'))
    status.classList.add('visually-hidden')
    frame.footer.dataset.exhausted = 'true'
    appendRaceControl(frame, status, control, `You’ve used all ${MAX_VERIFIED_CUP_STARTS} Cup runs.`)
    return
  }
  status.textContent += ` Run ${run + 1} of ${MAX_VERIFIED_CUP_STARTS} is next. ${MAX_VERIFIED_CUP_RESTARTS} retries per run.`
  appendRivalStart(frame, status, actions, { action: 'restart-verified-cup', attemptId: attempt.attemptId, remaining: attempt.remainingStarts },
    rival => actions.restart(attempt.attemptId, rival))
}

function matchesPreparation(preparation: WeeklyCupPreparation, attempt: OfficialAttempt | null): boolean {
  if (!attempt) return preparation.attemptId === null
  return preparation.attemptId === attempt.attemptId && finishedOfficialCupRun(attempt)
}

function renderActions(frame: Frame, status: HTMLElement, actions: Actions, attempt: OfficialAttempt | null): void {
  frame.footer.replaceChildren()
  delete frame.footer.dataset.exhausted
  status.classList.remove('visually-hidden')
  if (actions.preparation && !matchesPreparation(actions.preparation, attempt)) {
    status.textContent = 'This run changed. Go back to review the current Cup.'
    return
  }
  if (!attempt) {
    status.textContent = `${MAX_VERIFIED_CUP_RESTARTS} retries per run, shared across all rounds.`
    appendRivalStart(frame, status, actions, { action: 'prepare-weekly-cup', attemptId: null, remaining: MAX_VERIFIED_CUP_STARTS }, actions.continue)
    return
  }
  if (finishedOfficialCupRun(attempt)) {
    appendReplay(frame, status, actions, attempt)
    return
  }
  const run = MAX_VERIFIED_CUP_STARTS - attempt.remainingStarts
  const verified = attempt.status === 'ready' && !attempt.roundRestartRequired ? '' : ` · ${attempt.roundTimesMs.length}/${actions.rounds} rounds verified`
  status.textContent = `Run ${run} of ${MAX_VERIFIED_CUP_STARTS}${verified} · ${attempt.remainingRestarts}/${MAX_VERIFIED_CUP_RESTARTS} retries left this run`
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
  status.id = 'cup-attempt-status'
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
