import type { AppSnapshot } from '@/application/appState'
import type { RaceResult } from '@/application/race/raceSession'
import { MAX_VERIFIED_CUP_RESTARTS } from '@/domain/race/weeklyCupConfiguration'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { button, element } from '@/ui/dom'
import { formatRaceTime, formatMixedCupScore } from '@/ui/format'
import { createCupFinishFrame, createCupFinishHero } from './cupFinishFrame'
import type { ModalFrame } from './modalFrame'

export type TrackFinish = Pick<RaceResult, 'playerTime' | 'trackName'> & Partial<Pick<RaceResult, 'outcome'>>
type Finish = NonNullable<AppSnapshot['cupPractice']>
export interface CupResultActions {
  readonly retry: () => void
  readonly next: () => void
  readonly exit: () => void
}

const microsPerSecond = 1_000_000

export function cupTimeSeconds(finish: Finish, result: TrackFinish): number | null {
  return finish.verifiedTimeMicros === undefined ? result.playerTime : finish.verifiedTimeMicros / microsPerSecond
}

const primary = 'tf-menu-action tf-menu-action--primary'

function remainingText(left: number): string {
  return `${left} restart${left === 1 ? '' : 's'}`
}

function restartControl(left: number, confirm: () => void): HTMLButtonElement {
  const control = button('', 'retry-cup-practice', confirm, 'tf-menu-action cup-finish-restart')
  const copy = element('span', 'cup-restart-copy')
  const count = element('small')
  if (left) count.append(element('b', '', remainingText(left)), ' left in this Cup run')
  else count.textContent = 'No restarts left in this Cup run'
  copy.append(element('strong', '', 'Restart this track'), count)
  const meter = element('span', 'cup-restart-meter')
  meter.setAttribute('aria-hidden', 'true')
  for (let index = 0; index < MAX_VERIFIED_CUP_RESTARTS; index++) {
    meter.append(element('i', index < left ? 'available' : ''))
  }
  control.append(createRaceIcon('restart', 'cup-finish-icon'), copy, meter)
  control.disabled = left === 0
  return control
}

function driftHeading(finish: Finish): string {
  if (finish.status === 'complete') return 'Drift verified'
  if (finish.status === 'retry') return 'Drift not saved'
  if (finish.status === 'loading') return 'Restarting track…'
  if (finish.status === 'saving') return 'Checking score…'
  return finish.proofState ? 'Score pending' : 'Drift points'
}

function finishHeading(finish: Finish): string {
  if (finish.roundKind === 'drift') return driftHeading(finish)
  if (finish.status === 'complete') return 'Time verified'
  if (finish.status === 'retry') return 'Time not saved'
  if (finish.status === 'loading') return 'Restarting track…'
  if (finish.status === 'saving') return 'Checking time…'
  if (finish.proofState) return 'Time pending'
  return 'Track complete'
}

function confirmationCopy(finish: Finish, restart: boolean): string {
  const left = finish.remainingRestarts ?? 0
  if (!restart) return left ? 'You’ll need a restart to race this track again.' : 'You have no restarts left to finish this run.'
  const saved = finish.round > 1 ? 'Earlier times stay saved. ' : ''
  return `${saved}You’ll have ${remainingText(left - 1)} left in this Cup run.`
}

function trackChoices(frame: ModalFrame, finish: Finish, actions: CupResultActions, back: HTMLButtonElement): () => void {
  const provisional = finish.status === 'ready'
  const restart = restartControl(finish.remainingRestarts ?? 0, () => confirm(true))
  const last = finish.round === finish.totalRounds
  const metric = finish.roundKind === 'drift' ? 'score' : 'time'
  const keep = button(`Keep ${metric} & ${last ? 'finish' : 'continue'}`, 'next-cup-practice', actions.next, primary)
  keep.append(createRaceIcon('forward', 'cup-finish-icon'))
  const choices = provisional ? [restart, keep] : [restart, button('Back to Cup', 'exit-cup-practice', actions.exit, primary)]
  const warning = element('div', 'cup-finish-warning')
  warning.setAttribute('role', 'alert')
  function reset() {
    warning.remove()
    frame.footer.replaceChildren(...choices)
    back.setAttribute('aria-label', 'Back to Cup')
  }
  function confirm(replay: boolean) {
    const question = replay ? 'Use 1 restart for this track?' : `Leave without saving this ${metric}?`
    const discard = replay && provisional ? `Discard this ${metric} and use 1 restart?` : question
    warning.replaceChildren(element('strong', '', discard), element('span', '', confirmationCopy(finish, replay)))
    frame.body.append(warning)
    const cancel = button('Cancel', 'cancel-cup-finish', () => {
      reset()
      if (replay) restart.focus()
      else back.focus()
    }, 'tf-menu-action')
    const accept = replay
      ? button('Restart this track', 'confirm-restart-track', actions.retry, primary)
      : button('Leave track', 'confirm-leave-track', actions.exit, 'tf-menu-action button-danger')
    frame.footer.replaceChildren(cancel, accept)
    back.setAttribute('aria-label', 'Cancel')
    cancel.focus()
  }
  reset()
  return () => {
    if (warning.parentElement) reset()
    else if (provisional) confirm(false)
    else actions.exit()
  }
}

function appendScore(frame: ModalFrame, finish: Finish, result: TrackFinish) {
  if (finish.lineupScore) {
    const { points, rounds } = finish.lineupScore
    const details = element('div', 'cup-finish-details')
    const stats = element('dl', 'cup-finish-stats')
    rounds.forEach((round, index) => {
      stats.append(element('dt', '', `${index + 1} · ${round.kind === 'race' ? 'Race' : 'Drift'}`),
        element('dd', '', formatMixedCupScore(round.points)))
    })
    details.append(stats)
    frame.body.append(createCupFinishHero('Cup points', formatMixedCupScore(points), `${rounds.length} of ${finish.totalRounds} verified`), details)
    return
  }
  if (finish.mixedScore) {
    const { race, drift, raceMicros, points } = finish.mixedScore
    const details = element('div', 'cup-finish-details')
    const stats = element('dl', 'cup-finish-stats')
    stats.append(element('dt', '', `Race · ${formatRaceTime(raceMicros / microsPerSecond)}`),
      element('dd', '', formatMixedCupScore(race)),
      element('dt', '', `Drift · ${finish.driftPoints} pts`), element('dd', '', formatMixedCupScore(drift)))
    details.append(stats)
    frame.body.append(createCupFinishHero('Cup points', formatMixedCupScore(points), 'Both rounds verified'), details)
    return
  }
  if (finish.roundKind === 'drift' && result.outcome === 'timeout') {
    frame.body.append(createCupFinishHero('Time ran out', 'DNF', 'Cross the finish before the clock expires.'))
    return
  }
  const seconds = cupTimeSeconds(finish, result)
  const time = finish.roundKind === 'drift' ? finish.driftPoints?.toString() ?? null : seconds === null ? null : formatRaceTime(seconds)
  frame.body.append(createCupFinishHero(finishHeading(finish), time, finish.status === 'ready' && time ? 'Provisional' : undefined))
}

export function createOfficialCupResults(finish: Finish, result: TrackFinish, actions: CupResultActions): HTMLElement {
  const step = finish.totalRounds ? `Track ${finish.round} of ${finish.totalRounds}` : `Track ${finish.round}`
  const frame = createCupFinishFrame(result.trackName, `${finish.title} · ${step}`, 'screen')
  let onBack = actions.exit
  const back = button('', 'close-dialog', () => onBack(), 'modal-close modal-back')
  back.setAttribute('aria-label', 'Back to Cup')
  back.append(createRaceIcon('back', 'cup-finish-icon'))
  frame.header.prepend(back)
  frame.body.setAttribute('role', 'status')
  appendScore(frame, finish, result)
  if (finish.status === 'retry' || (finish.status === 'ready' && !finish.proofState)) {
    onBack = trackChoices(frame, finish, actions, back)
    return frame.overlay
  }
  appendTimeCheck(frame, finish, actions, back)
  return frame.overlay
}

function appendTimeCheck(frame: ModalFrame, finish: Finish, actions: CupResultActions, back: HTMLButtonElement): void {
  const advancing = finish.status === 'complete' && finish.round < (finish.totalRounds ?? 1)
  back.disabled = advancing || finish.status === 'loading' || finish.status === 'saving'
  if (advancing) {
    frame.body.append(element('p', 'cup-finish-note', `Loading next track · ${remainingText(finish.remainingRestarts ?? 0)} left in this Cup run`))
  } else if (finish.status === 'complete') {
    frame.footer.append(button('Done', 'exit-cup-practice', actions.next, primary))
  } else if (finish.proofState) {
    const metric = finish.roundKind === 'drift' ? 'score' : 'time'
    const note = finish.proofState === 'unconfirmed' ? 'Keep this screen open and try again. No restart needed.' : `Check the same ${metric} again without using a restart.`
    frame.body.append(element('p', 'cup-finish-note', note))
    frame.footer.append(button(`Check ${metric} again`, 'next-cup-practice', actions.next, primary))
  }
}
