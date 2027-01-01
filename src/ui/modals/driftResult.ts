import type { DriftOverlay } from '@/application/appState'
import type { DriftBest } from '@/application/ports/driftBestStore'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { CarId } from '@/domain/model'
import { titleArtworkByCar } from '@/presentation/titleArtwork'
import { DRIFT_MASTERY_STAR_COUNT, soloDriftStars } from '@/domain/progression/driftMastery'
import { driftNextGoal, type MasteryResultPresenter } from '@/ui/components/masteryStars'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createModalFrame } from './modalFrame'

const PRECISION = 2
const TIME_DIGITS = 3
type Result = NonNullable<DriftOverlay['result']>
type Summary = { title: string; car: CarId; result: Result; best: DriftBest | null | undefined }
type Actions = { prepare?: () => void; retry: () => void; close: () => void }

function points(score: number) {
  return `${score.toLocaleString('en-US')} pts`
}

export function showDriftTarget(hint: HTMLElement, overlay: DriftOverlay, car: CarId) {
  const best = overlay.bests?.[car]
  if (best) {
    hint.replaceChildren(element('span', 'drift-best-label', 'Personal best'), element('strong', '', points(best.score)),
      element('time', '', formatRaceTime(best.elapsed)))
  } else if (best === null) {
    hint.textContent = 'Personal best unavailable on this device.'
  } else {
    hint.textContent = overlay.bests ? 'Finish to set a personal best.' : 'Link drifts and finish before time runs out.'
  }
}

function statistic(name: string, value: string) {
  const row = element('div', 'drift-stat')
  row.append(element('dt', '', name), element('dd', '', value))
  return row
}

function outcome(result: Result) {
  if (!result.finished) return 'Time ran out'
  return result.newBest ? 'New personal best' : 'Finished'
}

function comparison({ result, best }: Summary) {
  if (!result.finished) return `${points(result.score)} banked`
  if (result.bestUnavailable) return 'Personal best not saved.'
  const previous = result.previousBest
  if (previous) {
    if (result.score > previous.score) return `+${points(result.score - previous.score)} over your best`
    const delta = (previous.elapsed - result.elapsed).toFixed(TIME_DIGITS)
    return `${Number(delta) ? delta : '<0.001'} s faster · Same score`
  }
  if (!best || result.newBest) return ''
  return `Best ${points(best.score)} · ${formatRaceTime(best.elapsed)}`
}

function verificationText(result: Result): string {
  const check = result.verification
  if (!check) return result.finished && !result.score ? 'Finish with points to earn a star.' : ''
  if (check.kind === 'unavailable') return check.message
  if (check.kind === 'pending') return check.retrying ? 'Verification pending · Retrying online' : 'Verifying run…'
  const mismatch = check.receipt.score !== result.score
  if (check.refreshFailed) return 'Verified · Refresh Career'
  return mismatch ? `Verified ${points(check.receipt.score)}` : ''
}

export function updateDriftVerification(panel: HTMLElement, result: Result, presenter: MasteryResultPresenter): void {
  const message = [verificationText(result), result.ghostUnavailable ? 'Ghost unavailable.' : ''].filter(Boolean).join(' ')
  if (panel.textContent !== message) panel.textContent = message
  panel.hidden = !message
  const check = result.verification
  if (check?.kind !== 'confirmed' || panel.dataset.receipt === check.receipt.raceId) return
  const { mastery, stars, car, raceId } = check.receipt
  const next = mastery && soloDriftStars(mastery) < DRIFT_MASTERY_STAR_COUNT ? driftNextGoal(mastery, car, result.skillGoal) : undefined
  panel.dataset.receipt = raceId
  panel.after(presenter.confirmed(check.receipt, { stars, next }))
}

export function driftFinish(summary: Summary, actions: Actions) {
  const { title, car, result } = summary
  const frame = createModalFrame(outcome(result), title, actions.close, 'results-modal race-summary drift-result')
  frame.overlay.style.setProperty('--session-artwork-image', `url("${titleArtworkByCar[car]}")`)
  frame.header.querySelector('.modal-title')?.classList.add('drift-outcome')
  const hero = element('p', 'results-finish-time')
  hero.append(element('strong', 'race-finish-time drift-points', result.finished ? points(result.score) : 'DNF'))
  const stats = element('dl', 'drift-stats')
  stats.setAttribute('aria-label', `${vehicleBodyLabel(car)} · Drift`)
  stats.append(
    statistic(result.finished ? 'Finish time' : 'Time limit', formatRaceTime(result.elapsed)),
    statistic('Scoring time', `${result.scoringSeconds.toFixed(PRECISION)} s`),
    statistic('Best slide', points(result.bestSlide)),
  )
  frame.body.append(hero)
  const message = comparison(summary)
  if (message) frame.body.append(element('p', 'drift-comparison', message))
  if (!result.finished && summary.best) {
    frame.body.append(element('p', 'drift-retained', `Best ${points(summary.best.score)} · ${formatRaceTime(summary.best.elapsed)}`))
  }
  if (actions.prepare) {
    const verification = element('p', 'drift-verification')
    verification.setAttribute('role', 'status')
    frame.body.append(verification)
  }
  frame.body.append(stats)
  const primary = element('div', 'results-primary-actions')
  const retry = button('Retry', 'drift-retry', actions.retry, 'button button-primary')
  retry.prepend(createRaceIcon('restart', 'result-icon'))
  primary.append(retry, actions.prepare ? button('Setup', 'drift-prepare', actions.prepare) : button('Back to Cup', 'drift-exit-training', actions.close))
  frame.footer.classList.add('results-footer')
  frame.footer.append(primary)
  return frame.overlay
}
