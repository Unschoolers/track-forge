import type { AppSnapshot } from '@/application/appState'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { CURATED_CUP_ROUNDS, cupRoundCount } from '@/application/race/circuitCup'
import { countdownCue, type RaceVehicle } from '@/domain/race/raceState'
import { canRequestManualRecovery } from '@/application/race/manualRecoveryAvailability'
import { button, element } from '@/ui/dom'
import { driftCue } from '@/ui/screens/driftCue'
import { RaceHudAnnouncements } from '@/ui/screens/raceHudAnnouncements'
import { setAttributeIfChanged, setDisabledIfChanged, setHiddenIfChanged, setTextIfChanged } from './raceHudDom'

export function createRaceHudCountdown(state: AppSnapshot) {
  const countdown = element('div', 'race-countdown')
  const countdownLights = element('div', 'countdown-lights')
  countdownLights.setAttribute('aria-hidden', 'true')
  for (const color of ['red', 'yellow', 'green']) {
    countdownLights.append(element('i', `countdown-light countdown-light-${color}`))
  }
  const countdownValue = element('span', 'countdown-value')
  countdownValue.dataset.raceCountdown = ''
  countdownValue.setAttribute('aria-live', 'polite')
  const cupTrack = state.currentTrack
  const roundIntro = cupTrack && state.cup ? element('div', 'cup-round-intro') : null
  if (roundIntro && cupTrack && state.cup) {
    roundIntro.append(
      element('span', 'label', `CUP · ROUND ${state.cup.index + 1}/${cupRoundCount(state.cup)}`),
      element('strong', undefined, cupTrack.name),
    )
    const focus = CURATED_CUP_ROUNDS.find(round => round.trackId === cupTrack.id)?.focus
    if (focus) roundIntro.append(element('span', undefined, focus))
    countdown.append(roundIntro)
  }
  countdown.append(countdownLights, countdownValue)
  const renderCountdown = (snapshot: RaceSessionSnapshot): void => {
    const { telemetry } = snapshot
    const countdownText =
      telemetry.waitingForStart
        ? 'WAIT'
        : telemetry.phase === 'countdown'
          ? String(countdownCue(telemetry.countdown)).toUpperCase()
        : telemetry.phase === 'running' && telemetry.elapsed < 0.7
          ? 'GO'
          : ''
    if (countdownValue.textContent !== countdownText) countdownValue.textContent = countdownText
    setAttributeIfChanged(countdown, 'data-signal', countdownText === 'GO' ? 'green' : countdownText === '3' ? 'red' : countdownText ? 'yellow' : '')
    countdown.classList.toggle('visible', countdownText !== '')
    if (roundIntro) setHiddenIfChanged(roundIntro, telemetry.phase !== 'countdown')
  }
  return { element: countdown, update: renderCountdown }
}

export function createRaceHudCheckpoint(recoverMissedGate: () => void) {
  const checkpointWarning = element('div', 'checkpoint-warning')
  checkpointWarning.dataset.checkpointWarning = ''
  checkpointWarning.hidden = true
  const checkpointMessage = element('strong', 'checkpoint-message')
  const checkpointTimer = element('span', 'checkpoint-timer')
  checkpointTimer.setAttribute('aria-hidden', 'true')
  const checkpointAnnouncement = element('span', 'visually-hidden')
  checkpointAnnouncement.setAttribute('aria-live', 'polite')
  const resetNow = button('RESET NOW', 'reset-checkpoint', recoverMissedGate, 'button checkpoint-reset')
  // Mobile input can cancel the synthesized click when a second racing finger
  // holds steering/brake. Recover on the touch down itself; retain click for
  // mouse, keyboard and assistive technology. The guard prevents a second reset.
  resetNow.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return
    event.preventDefault()
    event.stopPropagation()
    recoverMissedGate()
  })
  checkpointWarning.append(checkpointMessage, checkpointTimer, resetNow)
  const updateCheckpointWarning = (snapshot: RaceSessionSnapshot): void => {
    const missed = snapshot.state?.missedCheckpoint
    const visible = Boolean(missed && snapshot.telemetry.phase === 'running' && !snapshot.state?.paused)
    setHiddenIfChanged(checkpointWarning, !visible)
    setDisabledIfChanged(resetNow, !visible || !canRequestManualRecovery(snapshot))
    if (missed && visible) {
      const message = missed.gate === (snapshot.state?.timingGates?.length ?? 0) + 1
        ? 'MISSED FINISH LINE' : `MISSED CHECKPOINT ${missed.gate}`
      if (checkpointMessage.textContent !== message) {
        setTextIfChanged(checkpointMessage, message)
        setTextIfChanged(checkpointAnnouncement, `${message}. Return to the line or reset now.`)
      }
      setTextIfChanged(checkpointTimer, `Reset in ${Math.max(0, Math.ceil(missed.remainingSeconds))} s`)
      return
    }
    setTextIfChanged(checkpointMessage, '')
    setTextIfChanged(checkpointAnnouncement, '')
    setTextIfChanged(checkpointTimer, '')
  }
  return { element: checkpointWarning, announcement: checkpointAnnouncement, update: updateCheckpointWarning }
}

export function createRaceHudFeedback() {
  const raceBanner = element('div', 'race-event-banner')
  raceBanner.setAttribute('role', 'status')
  raceBanner.setAttribute('aria-live', 'polite')
  const slide = element('div', 'race-slide-cue')
  slide.dataset.raceDrift = ''
  slide.setAttribute('aria-hidden', 'true')
  const announcements = new RaceHudAnnouncements()
  const announce = (announcement: NonNullable<ReturnType<RaceHudAnnouncements['update']>>): void => {
    setAttributeIfChanged(raceBanner, 'data-kind', announcement.kind)
    // Fresh children restart the one-shot motion even for quick consecutive passes.
    raceBanner.replaceChildren(
      element('span', 'race-event-kicker', announcement.label),
      element('strong', 'race-event-title', announcement.title),
      element('span', 'race-event-detail', announcement.detail),
    )
  }
  const updateDriftCue = (snapshot: RaceSessionSnapshot, player: RaceVehicle | undefined): void => {
    const cue = driftCue(player, snapshot.telemetry.phase, snapshot.state?.paused ?? false)
    setTextIfChanged(slide, cue ?? '')
    slide.classList.toggle('visible', cue !== null)
  }
  const updateAnnouncement = (snapshot: RaceSessionSnapshot, now: number, checkpointHasPriority: boolean): void => {
    const announcement = announcements.update(snapshot, now)
    if (announcement) announce(announcement)
    const racing = snapshot.telemetry.phase === 'running' && snapshot.state?.paused !== true && snapshot.telemetry.elapsed >= 0.7
    const showBanner = racing && announcements.isActive(now) && !checkpointHasPriority
    setHiddenIfChanged(raceBanner, checkpointHasPriority)
    raceBanner.classList.toggle('visible', showBanner)
    if ((!racing || !announcements.isActive(now)) && raceBanner.childNodes.length > 0) raceBanner.replaceChildren()
  }
  return { banner: raceBanner, slide, updateDriftCue, updateAnnouncement, reset: () => announcements.reset() }
}
