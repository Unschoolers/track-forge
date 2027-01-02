import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { RaceCoaching } from '@/application/race/raceCoaching'
import type { TrainingSetupComparison } from '@/application/race/trainingSetupComparison'
import { createRaceCoaching, appendSetupComparison } from '@/ui/components/raceCoaching'
import { addResultSheet } from './resultSheet'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { formatGap } from '@/ui/screens/raceHudGap'
import { createCarPicker } from '@/ui/components/carPicker'
import type { CarId } from '@/domain/model'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { createGhostReplyControls, type GhostReplyAction } from '@/ui/components/ghostChallengeReply'
import { ghostRaceOutcome } from '@/application/race/ghostRaceOutcome'
import type { RankedRunStatus } from '@/application/race/rankedRaceFlow'
import { playerTuningLabel, PLAYER_TUNING_REVISION } from '@/domain/race/playerTuning'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import type { TimeMedal } from '@/application/race/raceRecords'
import { completedCupSubmission, cupRoundCount, cupStandings, cupTrackIds, type CircuitCup } from '@/application/race/circuitCup'
import { createTrainingStats } from '@/ui/screens/cupTrainingHud'
import type { RaceResult, RaceSessionSnapshot } from '@/application/race/raceSession'
import { cupBoardFor, cupPerformanceScore, cupScore } from '@/domain/race/cupLeaderboard'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { formatRaceTime, ordinalSuffix } from '@/ui/format'
import { createHighScores, createStandings } from '@/ui/components/scoreboard'
import { createModalFrame, type ModalFrame } from '@/ui/modals/modalFrame'
import { createFinishCelebration, medalForFinish } from '@/ui/components/finishMedal'

interface ResultsActions {
  readonly practiceSector?: ((gate: number) => void) | undefined
  readonly coaching?: RaceCoaching | undefined
  readonly trainingComparison?: TrainingSetupComparison | undefined
  readonly retry: () => void
  readonly training?: RaceSessionSnapshot['telemetry']
  readonly skinTrial?: boolean
  readonly ranked?: RankedRunStatus | undefined
  readonly submitRanked?: (() => void) | undefined
  readonly raceBestGhost?: (() => void) | undefined
  readonly replyChallengeResult?: GhostReplyAction | undefined
  readonly friendChallenge?: boolean | undefined
  readonly onChallengeSent?: (() => void) | undefined
  readonly shareChallengeResult?: (() => void) | undefined
  readonly challengeFriend?: (() => void) | undefined
  readonly exportRace?: (() => void) | undefined
  readonly diagnosticsOpened?: (() => void) | undefined
  readonly changeTrack?: () => void
  readonly swap?: { readonly car: CarId; readonly masteredCars?: readonly CarId[] | undefined; readonly appearances?: Readonly<Partial<Record<CarId, ShopAppearance>>> | undefined; readonly select: (car: CarId) => void } | undefined
  readonly home: () => void
  readonly garage?: (() => void) | undefined
}

function resultHeadline(result: RaceResult, timeTrial: boolean, boostPractice: boolean): string {
  if (result.outcome === 'abandoned') return 'RACE ABANDONED'
  if (result.outcome === 'water') return 'SUNK'
  const ghostOutcome = ghostRaceOutcome(result)
  if (ghostOutcome) return { won: 'GHOST BEATEN', tied: 'GHOST TIED', lost: 'GHOST WINS' }[ghostOutcome]
  if (boostPractice && result.outcome === 'finished') return 'BOOST PRACTICE COMPLETE'
  if (!timeTrial && result.playerPlace === 1 && result.outcome === 'finished' && result.ghostTime === undefined) return 'VICTORY!'
  if (result.newRecord) return 'NEW RECORD'
  return timeTrial ? 'TIME TRIAL COMPLETE' : `FINISHED ${result.playerPlace}${ordinalSuffix(result.playerPlace)}`
}

function resultContent(frame: ModalFrame, result: RaceResult, actions: ResultsActions, playerName?: string): HTMLElement {
  const timeTrial = result.mode === 'time-trial'
  const boostPractice = result.mode === 'boost-practice'
  const hasStandings = result.ghostTime === undefined && !timeTrial && !boostPractice && result.standings.length > 0
  if (result.outcome === 'abandoned') frame.body.append(element('p', 'modal-subtitle', 'Did not finish · No time, ghost or reward saved.'))
  if (result.practiceOnly && !actions.training) frame.body.append(element('p', 'modal-subtitle', 'Practice only. No record, ghost or reward saved.'))
  frame.overlay.dataset.modal = 'results'
  frame.overlay.dataset.outcome = result.outcome
  const details = element('div', 'race-breakdown')
  if (result.playerTime !== null) frame.body.append(createFinishTime(result.playerTime))
  if (boostPractice) frame.body.append(element('p', 'modal-subtitle', 'UNRANKED · BOOST ENABLED'))
  if (playerName && !hasStandings) details.append(element('p', 'modal-subtitle', `DRIVER · ${playerName}`))
  return details
}

function isFinalCup(cup: CircuitCup): boolean {
  return cup.index === cupRoundCount(cup) - 1 && (!cup.solo || cup.rounds.length === cupRoundCount(cup))
}

function summaryTitle(actions: ResultsActions, result: RaceResult, headline: string) {
  if (actions.skinTrial) return 'TEST DRIVE · COMPLETE'
  if (actions.training) return result.outcome === 'finished' && result.ghostTime === undefined ? 'TRAINING COMPLETE' : headline
  return result.practiceOnly ? 'CUP PRACTICE · COMPLETE' : headline
}

export function createSectorResult(result: RaceResult, gate: number, actions: { retry: () => void; fullRace: () => void; home: () => void }) {
  const title = result.outcome === 'finished' ? 'Sector complete' : 'Sector ended'
  const frame = createModalFrame(title, `Sector ${gate} · ${result.trackName}`, undefined, 'results-modal race-summary')
  frame.overlay.dataset.modal = 'results'
  const home = button('', 'results-home', actions.home, 'modal-close')
  home.append(createRaceIcon('home', 'result-icon'))
  home.setAttribute('aria-label', 'Home')
  frame.header.prepend(home)
  if (result.playerTime !== null) frame.body.append(createFinishTime(result.playerTime))
  frame.body.append(element('p', 'modal-subtitle', 'Standing start · Practice only'))
  frame.footer.append(button('Retry sector', 'retry-race', actions.retry, 'button button-primary'),
    button('Full race', 'return-to-full-race', actions.fullRace))
  return frame.overlay
}

function trainingResults(frame: ModalFrame, details: HTMLElement, result: RaceResult, actions: ResultsActions,
  telemetry: RaceSessionSnapshot['telemetry']): HTMLElement {
  appendGhostComparison(frame, result, actions)
  const stats = element('div', 'training-results')
  createTrainingStats(stats, telemetry)
  frame.body.append(stats, element('p', 'modal-subtitle', 'Training · Session stats clear on exit.'))
  if (actions.trainingComparison) appendSetupComparison(frame.body, details, actions.trainingComparison)
  if (actions.trainingComparison || actions.coaching) addBreakdown(frame, details, actions)
  const controls = element('div', 'results-primary-actions')
  controls.append(button('Restart', 'retry-cup-training', actions.retry, 'button button-primary'),
    button('Exit Training', 'exit-cup-training', actions.home, 'button'))
  frame.footer.append(controls)
  return frame.overlay
}

export function createResultsModal(
  result: RaceResult,
  actions: ResultsActions,
  cupAction?: { readonly cup: CircuitCup; readonly next: () => void },
  newTimeMedal?: TimeMedal | null,
  playerName?: string,
): HTMLElement {
  const timeTrial = result.mode === 'time-trial'
  const boostPractice = result.mode === 'boost-practice'
  const headline = resultHeadline(result, timeTrial, boostPractice)
  const title = summaryTitle(actions, result, headline)
  const frame = createModalFrame(title, result.trackName, undefined, 'results-modal race-summary')
  const details = resultContent(frame, result, actions, playerName)
  if (actions.training) return trainingResults(frame, details, result, actions, actions.training)
  if (!cupAction) appendRankedStatus(frame, actions)
  const finalCup = result.outcome !== 'abandoned' && cupAction && isFinalCup(cupAction.cup)
  appendResultRaceSummary(frame, details, result, actions, { finalCup: Boolean(finalCup), timeTrial, boostPractice, newTimeMedal, playerName })
  if (finalCup && cupAction) {
    frame.body.append(details)
    appendResultCupFinal(frame, actions, cupAction, playerName)
    return frame.overlay
  }
  if (cupAction) {
    if (result.outcome === 'abandoned') {
      frame.footer.append(button('RETRY', 'retry-race', actions.retry, 'button button-primary'),
        button('LEAVE CUP', 'results-home', actions.home, 'button'))
    } else appendResultCupRound(frame, details, actions, cupAction, playerName)
    addBreakdown(frame, details, actions)
    return frame.overlay
  }
  appendRaceActions(frame, result, actions)
  if (!frame.overlay.classList.contains('ghost-reply-results')) addBreakdown(frame, details, actions)
  return frame.overlay
}


function addBreakdown(frame: ModalFrame, details: HTMLElement, { coaching, practiceSector, trainingComparison }: ResultsActions): void {
  if (!details.childElementCount && !coaching) return
  const title = coaching || trainingComparison ? 'Race analysis' : 'Race details'
  const open = addResultSheet(frame, title, details, 'race-details')
  if (coaching) open.addEventListener('click', () => details.prepend(createRaceCoaching(coaching, practiceSector)), { once: true })
  open.classList.add('race-details-action')
  open.prepend(createRaceIcon('leaderboard', 'result-icon'))
  open.append(createRaceIcon('back', 'result-chevron'))
  frame.footer.prepend(open)
}

function appendResultCarBuilds(details: HTMLElement, result: RaceResult): void {
  if (result.standings.length || result.ghostPlayerTuning) {
    const builds = element('details', 'results-builds')
    builds.append(element('summary', 'results-history-toggle', 'CAR BUILDS'))
    for (const driver of result.standings) {
      const tuning = driver.player ? result.playerTuning : undefined
      const allocation = tuning?.allocation ?? DEFAULT_PLAYER_BUILDS[driver.car]
      builds.append(element('p', 'modal-subtitle',
        `${driver.player ? 'You · ' : ''}${vehicleBodyLabel(driver.car)} · ${tuning ? tuning.revision : 'Factory'} · ${playerTuningLabel({ revision: PLAYER_TUNING_REVISION, allocation })}`))
    }
    if (result.ghostPlayerTuning) builds.append(element('p', 'modal-subtitle',
      `Ghost · ${result.ghostPlayerTuning.revision} · ${playerTuningLabel(result.ghostPlayerTuning)}`))
    details.append(builds)
  }
}

function appendResultRaceDetails(frame: ModalFrame, details: HTMLElement, result: RaceResult, actions: ResultsActions, boostPractice: boolean): void {
  const detailsBar = element('div', 'results-details-bar')
  addSplitsDetails(frame, result, detailsBar)
  if (result.scoreSaveFailed) {
    frame.body.append(element('p', 'modal-subtitle', 'Race time could not be saved on this device.'))
  }
  if (result.ghostSaveFailed) {
    frame.body.append(element('p', 'modal-subtitle', 'Replay could not be saved on this device.'))
  }
  const replayStatus = result.ghostSaved
    ? element('p', 'modal-subtitle ghost-save-status', 'BEST GHOST SAVED')
    : result.savedGhostTime !== undefined
      ? element('p', 'modal-subtitle', `Best ghost ready: ${formatRaceTime(result.savedGhostTime)}`)
      : element('p', 'modal-subtitle race-diagnostics-label', 'RACE DATA READY')
  if (boostPractice) {
    detailsBar.append(element('p', 'modal-subtitle race-diagnostics-label', 'UNRANKED · NO RECORD OR GHOST SAVED'))
  } else if (actions.exportRace) {
    const target = element('div', 'race-diagnostics-target')
    target.dataset.action = 'race-diagnostics'
    target.setAttribute('role', 'button')
    target.setAttribute('tabindex', '0')
    target.setAttribute('aria-label', 'Race diagnostics. Press and hold to open.')
    target.append(replayStatus)
    const panel = element('div', 'race-diagnostics-panel')
    panel.hidden = true
    panel.append(
      element('p', 'modal-subtitle', 'ADVANCED · ALL-CAR RACE REPLAY'),
      element('p', 'modal-subtitle', 'Includes track, all cars, 60 Hz driving inputs and tire grip.'),
      button('EXPORT RACE FILE', 'export-race-diagnostics', actions.exportRace, 'button button-primary'),
      button('CLOSE', 'close-race-diagnostics', () => { panel.hidden = true }),
    )
    const open = (): void => {
      if (!target.isConnected || !panel.hidden) return
      panel.hidden = false
      actions.diagnosticsOpened?.()
    }
    bindDiagnosticsHold(target, open)
    detailsBar.append(target, panel)
  } else if (result.ghostSaved || result.savedGhostTime !== undefined) {
    detailsBar.append(replayStatus)
  }
  if (detailsBar.childElementCount) details.append(detailsBar)
}

function appendPersonalBest(destination: HTMLElement, result: RaceResult): void {
  if (result.playerTime !== null && result.previousBestTime !== undefined) {
    const delta = result.playerTime - result.previousBestTime
    const copy = delta < 0
      ? `${result.newRecord ? 'Personal best by' : 'Faster by'} ${formatRaceTime(-delta)}`
      : delta === 0 ? 'Personal best matched' : `Gap to best: ${formatRaceTime(delta)}`
    destination.append(element('p', 'modal-subtitle result-personal-best', copy))
  }
}

function appendResultRaceSummary(frame: ModalFrame, details: HTMLElement, result: RaceResult, actions: ResultsActions, { finalCup, timeTrial, boostPractice, newTimeMedal, playerName }: { finalCup: boolean; timeTrial: boolean; boostPractice: boolean; newTimeMedal: TimeMedal | null | undefined; playerName: string | undefined }): void {
  const medal = !finalCup && result.ghostTime === undefined && !timeTrial && !boostPractice
    ? medalForFinish(result.outcome, result.playerPlace) : null
  if (medal) frame.body.append(createFinishCelebration(medal, result.newRecord, true))
  appendPersonalBest(result.ghostTime === undefined ? frame.body : details, result)
  if (newTimeMedal) frame.body.append(element('p', 'race-finish-medal', `NEW ${newTimeMedal.toUpperCase()} TIME MEDAL`))
  if (result.ghostTime !== undefined) {
    appendGhostComparison(frame, result, actions)
  } else if (!timeTrial && result.standings.length) {
    details.append(element('h3', 'results-heading', 'STANDINGS'), createStandings(result.standings, result.rivalsFinishing, playerName))
  }
  appendResultCarBuilds(details, result)
  appendResultRaceDetails(frame, details, result, actions, boostPractice)
  appendTimeHistory(details, result)
}

function appendTimeHistory(details: HTMLElement, result: RaceResult): void {
  // A single freshly recorded time repeats the finish/standings. Keep history
  // available only when there is another run worth comparing.
  if (result.highScores.some(score => result.playerTime === null || Math.abs(score.time - result.playerTime) > 0.0005)) {
    const history = element('details', 'results-history')
    history.append(
      element('summary', 'results-history-toggle', `TOP TIMES · ${result.highScores.length}`),
      createHighScores(result.highScores, false),
    )
    details.append(history)
  }
}

function appendResultCupFinal(frame: ModalFrame, actions: ResultsActions, action: { readonly cup: CircuitCup; readonly next: () => void }, playerName: string | undefined): void {
  const details = element('details', 'cup-final-details')
  details.append(element('summary', 'results-history-toggle', 'Last race details'), ...Array.from(frame.body.childNodes),
    button('Retry last race', 'retry-race', actions.retry, 'button'))
  frame.overlay.classList.add('cup-final-results')
  frame.overlay.dataset.modal = 'cup-final'
  const title = frame.header.querySelector('.modal-title')
  if (title) title.textContent = cupFinalTitle(action.cup)
  const dialog = frame.overlay.querySelector('[role="dialog"]')
  dialog?.setAttribute('aria-label', cupFinalTitle(action.cup).toUpperCase())
  const subtitle = frame.header.querySelector('.modal-subtitle')
  if (subtitle) subtitle.textContent = championshipName(action.cup)
  appendChampionshipSummary(frame, action.cup, playerName)
  frame.body.append(details)
  groupCupDetails(frame)
  frame.footer.append(button('Finish Cup', 'next-cup-race', action.next, 'button button-primary'))
}

function appendResultCupRound(frame: ModalFrame, details: HTMLElement, actions: ResultsActions, action: { readonly cup: CircuitCup; readonly next: () => void }, playerName: string | undefined): void {
  const cup = action.cup
  if (cup.solo) {
    frame.body.append(element('h3', 'results-heading', `${cup.fixedBoard ? championshipName(cup).toUpperCase() : 'WORLD CUP'} · ROUND ${cup.index + 1}/${cupRoundCount(cup)}`))
    const total = cup.rounds.reduce((sum, round) => sum + (round[0]?.finishTimeMs ?? 0), 0)
    frame.body.append(element('p', 'modal-subtitle', `Combined time · ${formatRaceTime(total / 1000)}`))
    if (cup.rounds.length <= cup.index) frame.body.append(element('p', 'modal-subtitle', 'Complete this round before continuing.'))
  } else {
    frame.body.append(element('h3', 'results-heading', `CUP STANDINGS · RACE ${cup.index + 1}/${cupRoundCount(cup)}`))
    for (const [index, driver] of cupStandings(cup).entries()) {
      details.append(element('p', 'modal-subtitle', `${index + 1}. ${driver.id === 'player' ? playerName ?? driver.label : driver.label} · ${driver.points} points`))
    }
  }
  const next = button('NEXT RACE', 'next-cup-race', action.next, 'button button-primary')
  next.disabled = Boolean(cup.solo && cup.rounds.length <= cup.index)
  frame.header.prepend(button('Leave Cup', 'results-home', actions.home))
  frame.footer.append(
    button('RETRY', 'retry-race', actions.retry, 'button'),
    next,
  )
}

/** Present the target and completed-run margin independently of other race details. */
function appendGhostComparison(frame: ModalFrame, result: RaceResult, actions: ResultsActions): void {
  if (result.ghostTime === undefined) return
  const target = element('p', 'modal-subtitle results-ghost-target', `Ghost  ${formatRaceTime(result.ghostTime)}`)
  target.prepend(createRaceIcon('ghost', 'result-icon'))
  frame.body.append(target)
  if (result.playerTime === null || result.outcome !== 'finished') return
  const delta = result.playerTime - result.ghostTime
  if (!actions.friendChallenge && !actions.replyChallengeResult) {
    const tone = delta > 0 ? 'results-ghost-gap-behind' : ''
    target.append(element('strong', `results-ghost-gap ${tone}`, ghostRaceOutcome(result) === 'tied' ? 'Tied' : formatGap(delta)))
  } else if (isWinningGhostResult(result)) {
    frame.body.append(element('p', 'results-ghost-gap', `${formatRaceTime(-delta)} faster`))
  } else {
    frame.body.append(element('p', 'results-ghost-gap results-ghost-gap-behind',
      ghostRaceOutcome(result) === 'tied' ? 'Target time matched' : `${formatRaceTime(delta)} behind`))
  }
}

function canSubmitRanked(status: RankedRunStatus): boolean {
  return status.kind === 'ready' || (status.kind === 'failed' && status.retryable)
}

const MICROS_PER_SECOND = 1_000_000

function rankedResultMessage(status: RankedRunStatus): string {
  switch (status.kind) {
    case 'verified': return `Server verified · ${formatRaceTime(status.receipt.timeMicros / MICROS_PER_SECOND)}`
    case 'saving': return 'Saving your replay. Stay here until it’s saved.'
    case 'queued': return 'Replay saved on this device. Verification will retry automatically.'
    case 'submitting': return 'Verifying replay on the server…'
    case 'failed': return status.saved ? `Replay saved on this device. ${status.message}` : `Not verified · ${status.message}`
    default: return 'Ready to submit your exact race replay.'
  }
}

function appendRankedStatus(frame: ModalFrame, actions: ResultsActions): void {
  const status = actions.ranked
  if (!status || status.kind === 'idle' || status.kind === 'issuing' || status.kind === 'running') return
  const region = element('div', 'ranked-result-status')
  const message = statusText('modal-subtitle', rankedResultMessage(status))
  region.append(element('h3', 'results-heading', 'Ranked time trial'), message)
  if (actions.submitRanked && canSubmitRanked(status)) {
    region.append(button(status.kind === 'ready' ? 'Submit ranked time' : 'Retry verification', 'results-submit-ranked', actions.submitRanked, 'button'))
  }
  if (status.kind === 'ready') region.append(element('p', 'modal-subtitle', 'Leaving or restarting discards this proof.'))
  region.append(element('p', 'modal-subtitle', 'Other actions are casual.'))
  frame.body.append(region)
}

function appendRaceActions(frame: ModalFrame, result: RaceResult, actions: ResultsActions): void {
  frame.footer.classList.add('results-footer')
  if (isWinningGhostResult(result) && actions.replyChallengeResult) {
    appendDirectGhostReply(frame, actions, actions.replyChallengeResult)
    return
  }
  if (actions.friendChallenge || actions.replyChallengeResult) {
    appendFriendChallengeOutcome(frame, result, actions)
    return
  }
  appendSoloActions(frame, result, actions)
}

function appendSoloActions(frame: ModalFrame, result: RaceResult, actions: ResultsActions): void {
  const home = button('', 'results-home', actions.home, 'modal-close')
  home.setAttribute('aria-label', 'Home')
  home.append(createRaceIcon('home', 'result-icon'))
  frame.header.prepend(home)
  const more = element('div', 'result-options')
  const primary = element('div', 'results-primary-actions')
  const share = isWinningGhostResult(result) ? actions.shareChallengeResult : undefined
  const next = nextRaceAction(result, Boolean(share), Boolean(actions.raceBestGhost), Boolean(actions.swap))
  const place = (control: HTMLButtonElement, key: NextRaceAction): void => {
    if (key === next) {
      control.classList.add('button-primary')
      control.dataset.menuActionIntent = 'primary'
      primary.prepend(control)
    } else if (key === 'retry') primary.append(control)
    else more.append(control)
  }
  const retry = button(actions.ranked ? 'RACE AGAIN' : 'RETRY', 'retry-race', actions.retry)
  home.disabled = actions.ranked?.kind === 'saving'
  retry.disabled = home.disabled
  retry.prepend(createRaceIcon('restart', 'result-icon'))
  place(retry, 'retry')
  if (share) place(button('SEND BACK MY TIME', 'share-challenge-result', share), 'share')
  if (actions.raceBestGhost) place(button('RACE GHOST', 'race-best-ghost', actions.raceBestGhost), 'ghost')
  if (actions.swap) place(swapAction(frame, actions.swap), 'swap')
  if (actions.garage) {
    const tune = button('TUNE CAR', 'results-garage', actions.garage)
    if (next === 'retry') primary.append(tune)
    else more.append(tune)
  }
  appendMoreActions(frame, more, actions, !share && isCompletedRace(result) && result.mode !== 'boost-practice')
  frame.footer.append(primary)
}

function appendMoreActions(frame: ModalFrame, more: HTMLElement, actions: ResultsActions, canChallenge: boolean): void {
  if (actions.challengeFriend && canChallenge) {
    more.append(button('Challenge a friend', 'challenge-friend', actions.challengeFriend))
  }
  if (actions.changeTrack) more.append(button('Change track', 'change-track', actions.changeTrack))
  if (more.childElementCount) {
    const menu = addResultSheet(frame, 'More actions', more, 'result-options')
    menu.className = 'modal-close'
    menu.setAttribute('aria-label', 'More actions')
    menu.textContent = '•••'
    frame.header.append(menu)
  }

}

function swapAction(frame: ModalFrame, swap: NonNullable<ResultsActions['swap']>): HTMLButtonElement {
  const content = element('div')
  const open = addResultSheet(frame, 'Swap car & retry', content, 'swap-car-and-retry', 'cancel-car-swap')
  open.addEventListener('click', () => {
    const picker = createCarPicker(swap.car, swap.select, { masteredCars: swap.masteredCars, appearances: swap.appearances })
    picker.querySelector('.car-summary')?.remove()
    content.replaceChildren(picker)
    picker.querySelector<HTMLButtonElement>('.car-choice:not(.active)')?.focus()
  })
  return open
}

function showFriendChallengeHero(frame: ModalFrame): void {
  frame.overlay.classList.add('ghost-reply-results')
  const hero = Array.from(frame.body.children).filter(node =>
    node.matches('.results-finish-time, .results-ghost-target, .results-ghost-gap'))
  frame.body.replaceChildren(...hero)
}

/** A win is a completed social task; a loss offers a rematch. */
function appendFriendChallengeOutcome(frame: ModalFrame, result: RaceResult, actions: ResultsActions): void {
  showFriendChallengeHero(frame)
  const primary = element('div', 'results-primary-actions')
  const won = isWinningGhostResult(result)
  if (!won) primary.append(button('Race again', 'retry-race', actions.retry, 'button button-primary'))
  if (won) frame.body.append(element('p', 'modal-subtitle', 'Your time could not be sent from this session.'))
  primary.append(button('Home', 'results-home', actions.home, won ? 'button button-primary' : 'button'))
  frame.footer.replaceChildren(primary)
}

function appendDirectGhostReply(frame: ModalFrame, actions: ResultsActions, action: GhostReplyAction): void {
  showFriendChallengeHero(frame)
  const confirm = (): void => {
    frame.overlay.classList.remove('ghost-reply-step')
    frame.header.querySelector('[data-action="results-home"]')?.remove()
    frame.header.classList.remove('results-header-with-back')
    const confirmation = statusText('ghost-reply-confirmation', 'Winning ghost sent!')
    showFriendChallengeHero(frame)
    frame.body.append(confirmation)
    frame.footer.replaceChildren(button('Home', 'results-home', actions.home, 'button button-primary'))
  }
  // Rendering a previously sent result must not dispatch navigation during render.
  if (action.status === 'sent') { confirm(); return }
  frame.overlay.classList.add('ghost-reply-step')
  const back = button('‹', 'results-home', actions.home, 'modal-close')
  back.setAttribute('aria-label', 'Back to Home')
  frame.header.classList.add('results-header-with-back')
  frame.header.prepend(back)
  const controls = createGhostReplyControls(action, () => {
    confirm()
    const finish = actions.onChallengeSent ?? actions.home
    finish()
  })
  const reply = createUiSurface('section', 'result-reply', 'dense')
  reply.append(element('h3', 'ghost-reply-heading', 'Choose your reaction'),
    controls.reactions, controls.status, controls.save, controls.rules)
  frame.body.append(reply)
  frame.footer.replaceChildren(controls.send)
}

function isWinningGhostResult(result: RaceResult): boolean {
  return isCompletedRace(result) && ghostRaceOutcome(result) === 'won'
}

function isCompletedRace(result: RaceResult): boolean {
  return result.outcome === 'finished' && result.playerTime !== null && !result.practiceOnly
}

type NextRaceAction = 'retry' | 'share' | 'ghost' | 'swap'

/** Only recommend actions that this completed run can actually support. */
function nextRaceAction(result: RaceResult, canShare: boolean, canRaceGhost: boolean, canSwap: boolean): NextRaceAction {
  if (!isCompletedRace(result) || result.mode === 'boost-practice') return 'retry'
  if (result.ghostTime !== undefined) {
    return canShare && isWinningGhostResult(result) ? 'share' : 'retry'
  }
  if (canSwap && result.mode !== 'time-trial') return result.playerPlace === 1 ? 'swap' : 'retry'
  return canRaceGhost && result.newRecord ? 'ghost' : 'retry'
}

function createFinishTime(time: number): HTMLElement {
  const finishTime = element('p', 'results-finish-time')
  finishTime.append(
    element('span', undefined, 'FINISH TIME'),
    element('strong', 'race-finish-time', formatRaceTime(time)),
  )
  return finishTime
}

/**
 * Advanced timing stays out of the results summary. Swap the single dialog's
 * card instead of stacking dialogs, so focus and Escape remain predictable.
 */
function addSplitsDetails(frame: ModalFrame, result: RaceResult, container: HTMLElement): void {
  const splits = result.splits
  if (!splits?.length) return

  const summaryCard = frame.overlay.querySelector<HTMLElement>('.modal-card')
  const details = createModalFrame('RACE SPLITS', result.trackName, undefined, 'results-splits-modal')
  const detailsCard = details.overlay.querySelector<HTMLElement>('.modal-card')
  if (!summaryCard || !detailsCard) throw new Error('Race results modal is missing its dialog card')

  const header = element('div', 'results-splits-columns')
  header.append(
    element('span', undefined, 'CHECKPOINT'),
    element('span', undefined, 'SEGMENT'),
    element('span', undefined, 'ELAPSED'),
  )
  const list = element('div', 'results-splits-list')
  const hint = element('p', 'results-splits-instruction')
  list.append(...splits.map((split, index) => {
    const label = result.routeKind === 'point-to-point'
      ? (split.gate === (result.finishGate ?? 4) ? 'FINISH' : `CHECKPOINT ${split.gate}`)
      : `LAP ${split.lap + 1} · ${split.gate === (result.finishGate ?? 4) ? 'FINISH' : `CHECKPOINT ${split.gate}`}`
    const segment = split.time - (splits[index - 1]?.time ?? 0)
    const row = element('div', 'results-splits-detail-row')
    row.append(
      element('strong', undefined, label),
      element('span', undefined, formatRaceTime(segment)),
      element('span', undefined, formatRaceTime(split.time)),
    )
    return row
  }))
  details.body.append(hint, header, list)

  const scroller = createSplitsScroller(list, hint, frame.overlay, detailsCard, splits.length)

  const openButton = button(`VIEW SPLITS · ${splits.length}`, 'open-race-splits', () => {
    frame.overlay.replaceChildren(detailsCard)
    frame.overlay.classList.add('results-splits-open')
    frame.overlay.dataset.modal = 'race-splits'
    scroller.start()
    closeButton.focus()
  }, 'button results-splits-action')
  const close = (): void => {
    scroller.stop()
    frame.overlay.replaceChildren(summaryCard)
    frame.overlay.classList.remove('results-splits-open')
    frame.overlay.dataset.modal = frame.overlay.classList.contains('cup-final-results') ? 'cup-final' : 'results'
    openButton.focus()
  }
  const closeButton = button('BACK TO RESULTS', 'close-race-splits', close, 'button button-primary')
  details.footer.append(closeButton)
  detailsCard.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  })
  container.append(openButton)
}

/** Hidden on mobile (800 ms hold); right-click and keyboard remain accessible on desktop. */
function bindDiagnosticsHold(target: HTMLElement, open: () => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pointerId: number | undefined
  let startX = 0
  let startY = 0
  const cancel = (): void => {
    clearTimeout(timer)
    timer = undefined
    pointerId = undefined
  }
  target.addEventListener('pointerdown', event => {
    if (pointerId !== undefined || event.button !== 0) { cancel(); return }
    pointerId = event.pointerId
    startX = event.clientX
    startY = event.clientY
    timer = setTimeout(() => {
      timer = undefined
      pointerId = undefined
      open()
    }, 800)
  })
  target.addEventListener('pointermove', event => {
    if (event.pointerId !== pointerId) return
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 12) cancel()
  })
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
    target.addEventListener(type, cancel)
  }
  target.addEventListener('contextmenu', event => { event.preventDefault(); cancel(); open() })
  target.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open()
    }
  })
}

function cupFinalTitle(cup: CircuitCup): string {
  if (!cup.solo) return 'Cup standings'
  return cup.fixedBoard ? 'Cup complete' : 'World Cup complete'
}

function championshipName(cup: CircuitCup): string {
  const board = cupBoardFor(cupTrackIds(cup))
  return cup.weeklyId !== undefined ? 'Weekly World Cup' : board === 'classic-v1' ? 'Classic Cup' : board === 'curated-v1' ? 'Curated Cup' : 'Custom Cup'
}

function appendTimeTrialSummary(frame: ModalFrame, cup: CircuitCup): void {
  const run = completedCupSubmission(cup)
  const hero = createUiSurface('section', 'cup-final-placement', 'artwork')
  hero.append(element('strong', '', `ALL ${cupRoundCount(cup)} ROUNDS COMPLETE`), element('span', '', 'Worldwide placement is determined online'))
  frame.body.append(hero)
  if (run) {
    const stats = element('div', 'cup-final-stats')
    const time = element('div')
    time.append(element('small', '', 'Total time'), element('strong', '', formatRaceTime(cupScore(run).timeMs / 1000)))
    const score = element('div', 'cup-performance-score')
    score.append(element('small', '', 'Cup Score'), element('strong', '', cupPerformanceScore(cupScore(run).timeMs).toLocaleString('en-US')))
    stats.append(score, time)
    frame.body.append(stats)
  }
  const list = element('ol', 'cup-final-standings')
  list.setAttribute('aria-label', 'Round times')
  cup.rounds.forEach((round, index) => {
    const row = element('li')
    const time = round[0]?.finishTimeMs
    row.append(element('strong', '', `Round ${index + 1}`), element('span', '', time === undefined ? '—' : formatRaceTime(time / 1000)))
    list.append(row)
  })
  frame.body.append(list)
}

function appendCupPlacement(frame: ModalFrame, place: number): void {
  const medal = medalForFinish('finished', place)
  if (medal) {
    const celebration = createFinishCelebration(medal, false, true)
    const kicker = celebration.querySelector('.results-celebration-kicker')
    if (kicker) kicker.textContent = place === 1 ? 'CUP CHAMPION' : 'CHAMPIONSHIP PODIUM'
    frame.body.append(celebration)
  } else if (place > 0) {
    const hero = createUiSurface('section', 'cup-final-placement', 'artwork')
    hero.append(element('strong', '', `${place + ordinalSuffix(place).toUpperCase()} PLACE`), element('span', '', 'Championship complete'))
    frame.body.append(hero)
  }
}

function appendFinalStandings(frame: ModalFrame, standings: ReturnType<typeof cupStandings>, playerName?: string): void {
  const list = element('ol', 'cup-final-standings')
  list.setAttribute('aria-label', 'Championship standings')
  for (const [index, driver] of standings.entries()) {
    const row = element('li', driver.id === 'player' ? 'player' : '')
    row.append(element('strong', '', `${index + 1}. ${driver.id === 'player' ? playerName ?? driver.label : driver.label}`),
      element('span', '', `${driver.points} points`))
    list.append(row)
  }
  frame.body.append(list)
}

function appendChampionshipSummary(frame: ModalFrame, cup: CircuitCup, playerName?: string): void {
  if (cup.solo) {
    appendTimeTrialSummary(frame, cup)
    return
  }
  const standings = cupStandings(cup)
  const place = standings.findIndex(driver => driver.id === 'player') + 1
  appendCupPlacement(frame, place)
  const player = standings.find(driver => driver.id === 'player')
  const stats = element('div', 'cup-final-stats')
  const points = element('div')
  const pointsLabel = element('small', '', 'Total points')
  points.append(pointsLabel, element('strong', '', String(player?.points ?? 0)))
  const time = element('div')
  const times = cup.rounds.map(round => round.find(driver => driver.id === 'player')?.finishTimeMs)
  time.append(element('small', '', 'Total time'), element('strong', '', times.every(value => value !== undefined) && times.length
    ? formatRaceTime(times.reduce<number>((total, value) => total + (value ?? 0), 0) / 1000) : '—'))
  const run = completedCupSubmission(cup)
  if (run) {
    const score = element('div', 'cup-performance-score')
    score.append(element('small', '', 'Cup Score'), element('strong', '', cupPerformanceScore(cupScore(run).timeMs).toLocaleString('en-US')))
    stats.append(score, time)
    pointsLabel.textContent = 'Local placement points'
    points.classList.add('cup-local-points')
    stats.append(points)
    frame.body.append(stats)
  } else {
    stats.append(points, time)
    frame.body.append(stats)
  }
  appendFinalStandings(frame, standings, playerName)
  if (!run) frame.body.append(element('p', 'cup-final-note', 'Local championship · No online result available.'))
}

export function createCupFinalModal(cup: CircuitCup, finish: () => void, playerName?: string, archive?: { close: () => void; retryable: boolean }): HTMLElement {
  const frame = createModalFrame(cupFinalTitle(cup).toUpperCase(), championshipName(cup), archive?.close, 'results-modal race-summary cup-final-results')
  frame.overlay.dataset.modal = 'cup-final'
  appendChampionshipSummary(frame, cup, playerName)
  groupCupDetails(frame)
  if (!archive || archive.retryable) frame.footer.append(button(archive ? 'Retry publication' : 'Finish Cup', 'next-cup-race', finish, 'button button-primary'))
  return frame.overlay
}

function groupCupDetails(frame: ModalFrame): void {
  const details = element('div', 'race-breakdown')
  details.append(...frame.body.querySelectorAll('.cup-final-standings, .cup-final-details'))
  frame.header.append(addResultSheet(frame, 'Standings', details, 'cup-standings'))
}

function createSplitsScroller(list: HTMLElement, hint: HTMLElement, overlay: HTMLElement, detailsCard: HTMLElement, count: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let paused = false
  let overflowing = false
  const stop = (): void => { clearTimeout(timer); timer = undefined }
  const updateHint = (): void => {
    hint.textContent = !overflowing ? `${count} splits recorded`
      : paused ? 'PAUSED · TAP TO RESUME' : 'AUTO-SCROLL · TAP TO PAUSE'
    if (overflowing) {
      list.setAttribute('role', 'button')
      list.setAttribute('tabindex', '0')
      list.setAttribute('aria-pressed', String(paused))
      list.setAttribute('aria-label', paused ? 'Splits paused. Tap to resume.' : 'Splits auto-scrolling. Tap to pause.')
    } else {
      list.removeAttribute('role')
      list.removeAttribute('tabindex')
      list.removeAttribute('aria-pressed')
      list.removeAttribute('aria-label')
    }
  }
  const schedule = (): void => {
    if (paused || !overflowing) return
    timer = setTimeout(() => {
      timer = undefined
      if (!overlay.isConnected || overlay.firstElementChild !== detailsCard || paused) return
      const bottom = list.scrollHeight - list.clientHeight
      const step = list.firstElementChild?.getBoundingClientRect().height || 42
      list.style.scrollBehavior = list.scrollTop >= bottom - 1 ? 'auto' : 'smooth'
      list.scrollTop = list.scrollTop >= bottom - 1 ? 0 : Math.min(bottom, list.scrollTop + step)
      schedule()
    }, 2700)
  }
  const toggle = (): void => {
    if (!overflowing) return
    paused = !paused
    stop()
    updateHint()
    schedule()
  }
  list.addEventListener('click', toggle)
  list.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && overflowing) {
      event.preventDefault()
      toggle()
    }
  })

  function start(): void {
    list.scrollTop = 0
    overflowing = list.scrollHeight > list.clientHeight + 1
    paused = typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    updateHint()
    schedule()
  }
  return { start, stop }
}
