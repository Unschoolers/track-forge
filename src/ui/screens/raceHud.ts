import type { AppSnapshot } from '@/application/appState'
import { CURATED_CUP_ROUNDS, cupRoundCount } from '@/application/race/circuitCup'
import type { RaceControlsPort } from '@/application/ports/input'
import type {
  RaceSessionPort,
  RaceSessionSnapshot,
} from '@/application/race/raceSession'
import type { Unsubscribe } from '@/application/eventBus'
import { countdownCue, manualRecoveryTicksRemaining } from '@/domain/race/raceState'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { bindRacePointer, STEERING_RANGE_PX } from '@/phaser/input/racePointer'
import { driftCue } from '@/ui/screens/driftCue'
import { createRaceMinimap } from '@/ui/components/raceMinimap'
import { upcomingRaceTurnCue } from '@/ui/components/raceTurnCue'
import type { RoadPath } from '@/domain/track/pathBuilder'

// Keep race-position celebrations stable without delaying the live position HUD.
const POSITION_CHANGE_HOLD_MS = 600

export interface RaceHudMount {
  readonly element: HTMLElement
  destroy(): void
}

export function createRaceHud(
  state: AppSnapshot,
  raceSession: RaceSessionPort,
  controls: RaceControlsPort,
  actions: { readonly pause: () => void },
): RaceHudMount {
  const screen = element('section', 'screen race-screen')
  screen.dataset.screen = 'race'
  const hud = element('header', 'race-hud')
  const position = element('div', 'hud-card race-position')
  const positionValue = element('strong', 'hud-value', '1/4')
  positionValue.dataset.racePosition = ''
  const positionLabel = element('span', 'label', 'POSITION')
  position.append(positionValue, positionLabel)
  const minimap = createRaceMinimap()
  const turnCue = element('div', 'race-turn-cue')
  turnCue.setAttribute('role', 'img')
  turnCue.hidden = true
  const leftHud = element('div', 'race-hud-left')
  leftHud.append(position, minimap.element, turnCue)

  const lap = element('div', 'hud-card race-timing align-right')
  const lapValue = element('strong', 'hud-value', '1/3')
  lapValue.dataset.raceLap = ''
  const timeValue = element('span', 'label', '00:00.000')
  timeValue.dataset.raceTime = ''
  const lapTimes = element('span', 'label')
  lapTimes.dataset.raceLapTimes = ''
  const splitTime = element('span', 'label')
  splitTime.dataset.raceSplit = ''
  const gap = element('span', 'label')
  gap.dataset.raceGhostGap = ''
  const pause = button('☰', 'pause', actions.pause, 'icon-button')
  pause.setAttribute('aria-label', raceSession.snapshot().setup?.mode === 'nearby' ? 'Race menu' : 'Pause race')
  position.append(gap)
  lap.append(lapValue, timeValue, lapTimes, splitTime)
  hud.append(leftHud, pause, lap)


  const raceBanner = element('div', 'race-event-banner')
  raceBanner.setAttribute('role', 'status')
  raceBanner.setAttribute('aria-live', 'polite')
  const slide = element('div', 'race-slide-cue')
  slide.dataset.raceDrift = ''
  slide.setAttribute('aria-hidden', 'true')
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

  const controlsBar = element('footer', 'race-controls')
  controlsBar.dataset.layout = state.preferences.steeringLayout ?? 'drag'
  controlsBar.dataset.hand = state.preferences.steeringHand ?? 'left'
  controlsBar.dataset.size = state.preferences.controlSize ?? 'standard'
  const steeringGroup = element('div', 'race-steering')
  const steeringButtons = element('div', 'steering-buttons')
  const left = button('◀', 'steer-left', () => undefined, 'steer-button')
  const right = button('▶', 'steer-right', () => undefined, 'steer-button')
  left.setAttribute('aria-label', 'Steer left')
  right.setAttribute('aria-label', 'Steer right')
  steeringButtons.append(left, right)
  const steering = element('div', 'steering-pad')
  steering.dataset.raceSteering = ''
  steering.setAttribute('role', 'slider')
  steering.setAttribute('aria-label', 'Steering')
  steering.setAttribute('aria-valuemin', '-1')
  steering.setAttribute('aria-valuemax', '1')
  steering.setAttribute('aria-valuenow', '0')
  const steeringThumb = element('i', 'steering-thumb')
  steering.append(steeringThumb)
  const brake = button('BRAKE', 'brake', () => undefined, 'brake-button')
  brake.setAttribute('aria-label', 'Brake')
  const boostControl = element('div', 'race-boost-control')
  boostControl.dataset.raceBoost = ''
  const boostMeter = element('div', 'race-boost-meter')
  boostMeter.setAttribute('role', 'meter')
  boostMeter.setAttribute('aria-label', 'Drift boost charge')
  boostMeter.setAttribute('aria-valuemin', '0')
  boostMeter.setAttribute('aria-valuemax', '100')
  boostMeter.setAttribute('aria-valuenow', '0')
  boostMeter.dataset.phase = 'charging'
  const boostFill = element('i', 'race-boost-fill')
  const boostStatus = element('span', 'race-boost-status', 'DRIFT BOOST')
  boostMeter.append(boostFill, boostStatus)
  const boost = button('BOOST', 'boost', () => undefined, 'boost-button')
  boost.setAttribute('aria-label', 'Activate drift boost')
  boost.title = 'Activate drift boost (Shift)'
  boostControl.append(boostMeter, boost)
  const throttle = button('GAS', 'throttle', () => undefined, 'throttle-button')
  throttle.setAttribute('aria-label', 'Accelerate')
  const recoverPlayer = (): void => {
    const state = raceSession.snapshot().state
    if (state?.phase !== 'running' || state.paused ||
        manualRecoveryTicksRemaining(state.vehicles.find(vehicle => vehicle.player), state.tick) > 0) return
    controls.reset()
    updateControls()
    raceSession.resetPlayer()
  }
  const recover = button('RECOVER', 'recover', recoverPlayer, 'button recover-button')
  const checkpointWarning = element('div', 'checkpoint-warning')
  checkpointWarning.dataset.checkpointWarning = ''
  checkpointWarning.hidden = true
  const checkpointMessage = element('strong', 'checkpoint-message')
  const checkpointTimer = element('span', 'checkpoint-timer')
  checkpointTimer.setAttribute('aria-hidden', 'true')
  const checkpointAnnouncement = element('span', 'visually-hidden')
  checkpointAnnouncement.setAttribute('aria-live', 'polite')
  const recoverMissedGate = (): void => {
    if (raceSession.snapshot().state?.missedCheckpoint) recoverPlayer()
  }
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
  const pedals = element('div', 'race-pedals')
  pedals.append(recover, boostControl, brake, throttle)
  const steeringHint = element('div', 'touch-steer-hint', '↔ DRAG TO STEER')
  steeringHint.setAttribute('aria-hidden', 'true')
  steeringGroup.append(steering, steeringHint, steeringButtons)
  controlsBar.append(steeringGroup, pedals)
  screen.append(hud, raceBanner, slide, countdown, checkpointWarning, checkpointAnnouncement, controlsBar)

  const updateControls = (): void => {
    const input = controls.snapshot()
    steering.setAttribute('aria-valuenow', input.steering.toFixed(2))
    steeringThumb.style.transform = `translateX(${input.steering * STEERING_RANGE_PX}px)`
    left.classList.toggle('pressed', input.steering < 0)
    right.classList.toggle('pressed', input.steering > 0)
    brake.classList.toggle('pressed', input.braking)
    throttle.classList.toggle('pressed', input.throttle > 0)
  }
  const steeringBinding = bindRacePointer(
    steering, 'steering', controls, updateControls,
    () => state.preferences.steeringSensitivity,
  )
  const leftBinding = bindRacePointer(left, 'left', controls, updateControls)
  const rightBinding = bindRacePointer(right, 'right', controls, updateControls)
  const brakeBinding = bindRacePointer(brake, 'brake', controls, updateControls)
  const throttleBinding = bindRacePointer(throttle, 'throttle', controls, updateControls)
  const boostBinding = bindRacePointer(boost, 'boost', controls, updateControls)
  const bindPedalKeyboard = (target: HTMLButtonElement, pedal: 'brake' | 'throttle'): (() => void) => {
    const keyChange = (event: KeyboardEvent, pressed: boolean): void => {
      if (event.key !== ' ' && event.key !== 'Enter') return
      event.preventDefault()
      // A focused pedal owns its press. Keyup can also clear a global Space
      // press that began before focus moved to the pedal.
      if (pressed) event.stopPropagation()
      if (pressed && (target.disabled || event.repeat)) return
      controls.setPedalKeyboard(pedal, event.key, pressed)
      updateControls()
    }
    const down = (event: KeyboardEvent): void => keyChange(event, true)
    const up = (event: KeyboardEvent): void => keyChange(event, false)
    const blur = (): void => {
      controls.setPedalKeyboard(pedal, ' ', false)
      controls.setPedalKeyboard(pedal, 'Enter', false)
      updateControls()
    }
    target.addEventListener('keydown', down)
    target.addEventListener('keyup', up)
    target.addEventListener('blur', blur)
    return () => {
      blur()
      target.removeEventListener('keydown', down)
      target.removeEventListener('keyup', up)
      target.removeEventListener('blur', blur)
    }
  }
  const bindSteeringKeyboard = (target: HTMLButtonElement, direction: -1 | 1): (() => void) => {
    const change = (event: KeyboardEvent, pressed: boolean): void => {
      if (event.key !== ' ' && event.key !== 'Enter') return
      event.preventDefault()
      if (pressed) event.stopPropagation()
      if (pressed && (event.repeat || target.disabled)) return
      controls.setSteeringButtonKeyboard(direction, event.key, pressed)
      updateControls()
    }
    const down = (event: KeyboardEvent): void => change(event, true)
    const up = (event: KeyboardEvent): void => change(event, false)
    const blur = (): void => {
      controls.setSteeringButtonKeyboard(direction, ' ', false)
      controls.setSteeringButtonKeyboard(direction, 'Enter', false)
      updateControls()
    }
    target.addEventListener('keydown', down)
    target.addEventListener('keyup', up)
    target.addEventListener('blur', blur)
    return () => { blur(); target.removeEventListener('keydown', down); target.removeEventListener('keyup', up); target.removeEventListener('blur', blur) }
  }
  const unbindLeftKeyboard = bindSteeringKeyboard(left, -1)
  const unbindRightKeyboard = bindSteeringKeyboard(right, 1)
  const unbindBrakeKeyboard = bindPedalKeyboard(brake, 'brake')
  const unbindThrottleKeyboard = bindPedalKeyboard(throttle, 'throttle')
  const bindBoostKeyboard = (target: HTMLButtonElement): (() => void) => {
    const change = (event: KeyboardEvent, pressed: boolean): void => {
      if (event.key !== ' ' && event.key !== 'Enter') return
      event.preventDefault()
      if (pressed) event.stopPropagation()
      if (pressed && (target.disabled || event.repeat)) return
      controls.setBoostKeyboard(event.key, pressed)
      updateControls()
    }
    const down = (event: KeyboardEvent): void => change(event, true)
    const up = (event: KeyboardEvent): void => change(event, false)
    const blur = (): void => {
      controls.setBoostKeyboard(' ', false)
      controls.setBoostKeyboard('Enter', false)
      updateControls()
    }
    target.addEventListener('keydown', down)
    target.addEventListener('keyup', up)
    target.addEventListener('blur', blur)
    return () => { blur(); target.removeEventListener('keydown', down); target.removeEventListener('keyup', up); target.removeEventListener('blur', blur) }
  }
  const unbindBoostKeyboard = bindBoostKeyboard(boost)
  const onBlur = (): void => {
    controls.reset()
    updateControls()
  }
  const onVisibility = (): void => {
    if (document.hidden) onBlur()
  }
  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibility)

  let confirmedPosition: number | null = null
  let pendingPosition: { value: number; since: number } | null = null
  let lastRunId = raceSession.snapshot().runId
  let lastLap: number | null = null
  let bannerUntil = 0
  let previousPaused: boolean | undefined
  let previousPhase: RaceSessionSnapshot['telemetry']['phase'] | undefined
  let cuePath: RoadPath | undefined
  let cueIndex = -1
  let cueReversed = false
  const announce = (
    label: string,
    title: string,
    detail: string,
    kind: 'gain' | 'lead' | 'loss' | 'lap',
    now: number,
    duration: number,
  ): void => {
    raceBanner.dataset.kind = kind
    // Fresh children restart the one-shot motion even for quick consecutive passes.
    raceBanner.replaceChildren(
      element('span', 'race-event-kicker', label),
      element('strong', 'race-event-title', title),
      element('span', 'race-event-detail', detail),
    )
    bannerUntil = now + duration
  }
  const update = (snapshot: RaceSessionSnapshot): void => {
    if (snapshot.runId !== lastRunId) {
      lastRunId = snapshot.runId
      confirmedPosition = null
      pendingPosition = null
      lastLap = null
      bannerUntil = 0
    }
    const paused = snapshot.state?.paused ?? false
    const phase = snapshot.telemetry.phase
    if ((previousPaused !== undefined && paused !== previousPaused) ||
      (previousPhase !== undefined && phase !== previousPhase && (phase === 'finished' || previousPhase === 'finished'))) {
      controls.reset()
    }
    previousPaused = paused
    previousPhase = phase
    left.disabled = paused || phase === 'finished'
    right.disabled = paused || phase === 'finished'
    throttle.disabled = paused || phase === 'finished'
    brake.disabled = paused || phase === 'finished'
    const boostPractice = String(snapshot.setup?.mode) === 'boost-practice'
    boostControl.hidden = !boostPractice
    throttle.hidden = state.preferences.pedalMode !== 'manual'
    pedals.classList.toggle('manual', state.preferences.pedalMode === 'manual')
    updateControls()
    recover.disabled = snapshot.state?.phase !== 'running' || snapshot.state.paused ||
      manualRecoveryTicksRemaining(snapshot.state.vehicles.find(vehicle => vehicle.player), snapshot.state.tick) > 0
    const telemetry = snapshot.telemetry
    const missed = snapshot.state?.missedCheckpoint
    checkpointWarning.hidden = !missed || phase !== 'running' || paused
    resetNow.disabled = checkpointWarning.hidden
    if (missed && !checkpointWarning.hidden) {
      const message = missed.gate === (snapshot.state?.timingGates?.length ?? 0) + 1
        ? 'MISSED FINISH LINE' : `MISSED CHECKPOINT ${missed.gate}`
      if (checkpointMessage.textContent !== message) {
        checkpointMessage.textContent = message
        checkpointAnnouncement.textContent = `${message}. Return to the line or reset now.`
      }
      const timerLabel = `Reset in ${Math.max(0, Math.ceil(missed.remainingSeconds))} s`
      if (checkpointTimer.textContent !== timerLabel) checkpointTimer.textContent = timerLabel
    } else {
      if (checkpointMessage.textContent) checkpointMessage.textContent = ''
      if (checkpointAnnouncement.textContent) checkpointAnnouncement.textContent = ''
    }
    const player = snapshot.state?.vehicles.find((car) => car.player)
    minimap.update(snapshot, snapshot.setup?.mode === 'nearby' ? raceSession.nearbyGhosts?.() ?? [] : [])
    const path = snapshot.state?.path
    const index = player?.pathIndex ?? -1
    const reversed = snapshot.state?.reversed ?? false
    if (path !== cuePath || index !== cueIndex || reversed !== cueReversed) {
      cuePath = path
      cueIndex = index
      cueReversed = reversed
      const cue = path && player ? upcomingRaceTurnCue(path, index, reversed) : null
      turnCue.hidden = !cue
      turnCue.textContent = cue?.direction === 'left' ? '↰' : cue?.direction === 'right' ? '↱' : ''
      if (cue) turnCue.setAttribute('aria-label', `Turn ${cue.direction} ahead`)
      else turnCue.removeAttribute('aria-label')
    }
    const boostSnapshot = (player as { readonly driftBoost?: { readonly charge: number; readonly phase: string } } | undefined)?.driftBoost
    const boostCharge = Math.max(0, Math.min(1, boostSnapshot?.charge ?? 0))
    boost.disabled = !boostPractice || paused || phase !== 'running' || boostSnapshot?.phase !== 'ready'
    boostMeter.setAttribute('aria-valuenow', String(Math.round(boostCharge * 100)))
    boostMeter.setAttribute('aria-valuetext', boostSnapshot?.phase === 'ready'
      ? 'Ready' : `${Math.round(boostCharge * 100)} percent charged`)
    boostMeter.dataset.phase = boostSnapshot?.phase ?? 'charging'
    boostFill.style.transform = `scaleX(${boostCharge})`
    boostStatus.textContent = boostSnapshot?.phase === 'active' ? 'BOOST ACTIVE' :
      boostSnapshot?.phase === 'ready' ? 'BOOST READY' :
        boostSnapshot?.phase === 'returning' ? 'RETURNING' : `CHARGING ${Math.round(boostCharge * 100)}%`
    const cue = driftCue(player, telemetry.phase, snapshot.state?.paused ?? false)
    slide.textContent = cue ?? ''
    slide.classList.toggle('visible', cue !== null)
    const now = performance.now()
    const racing = phase === 'running' && !paused && telemetry.elapsed >= 0.7
    const nearby = snapshot.setup?.mode === 'nearby'
    const canAnnouncePosition = telemetry.vehicleCount > 1 &&
      ((snapshot.setup?.mode ?? 'normal') === 'normal' || (nearby && telemetry.positionKnown))
    if (!racing || !canAnnouncePosition) {
      // Countdown, pause, finish and unknown Nearby ranks establish a fresh baseline.
      // They must not create fictitious passes when gameplay resumes.
      confirmedPosition = canAnnouncePosition ? telemetry.position : null
      pendingPosition = null
    } else if (confirmedPosition === null) {
      confirmedPosition = telemetry.position
    } else if (telemetry.position === confirmedPosition) {
      // Briefly swapping ranks at the timing line is not a confirmed overtake.
      pendingPosition = null
    } else if (pendingPosition?.value !== telemetry.position) {
      pendingPosition = { value: telemetry.position, since: now }
    }
    if (!racing) {
      bannerUntil = 0
    } else if (telemetry.routeKind !== 'point-to-point' && lastLap !== null && telemetry.lap > lastLap &&
      telemetry.lap + 1 === telemetry.totalLaps) {
      announce('THE DECIDING LAP', 'FINAL LAP!', 'EVERY SECOND COUNTS', 'lap', now, 1450)
    } else if (
      confirmedPosition !== null &&
      pendingPosition !== null &&
      now - pendingPosition.since >= POSITION_CHANGE_HOLD_MS &&
      now >= bannerUntil
    ) {
      // Do not restart a visible animation; confirm only the rank that still holds.
      const nextPosition = pendingPosition.value
      const gained = confirmedPosition - nextPosition
      confirmedPosition = nextPosition
      pendingPosition = null
      const count = Math.abs(gained)
      const detail = `${count} PLACE${count === 1 ? '' : 'S'} ${gained > 0 ? 'GAINED' : 'LOST'} · P${nextPosition}/${telemetry.vehicleCount}`
      if (gained > 0) {
        const lead = nextPosition === 1
        announce(lead ? 'YOU OWN THE FRONT' : 'NICE MOVE', lead ? 'LEAD TAKEN!' : 'OVERTAKE!', detail, lead ? 'lead' : 'gain', now, 1650)
      } else {
        announce('FIGHT BACK', 'YOU GOT PASSED!', detail, 'loss', now, 1400)
      }
    }
    const checkpointHasPriority = !checkpointWarning.hidden
    const showBanner = racing && now < bannerUntil && !checkpointHasPriority
    raceBanner.hidden = checkpointHasPriority
    raceBanner.classList.toggle('visible', showBanner)
    if ((!racing || now >= bannerUntil) && raceBanner.textContent) raceBanner.replaceChildren()
    lastLap = telemetry.lap
    const ghostRace = (snapshot.setup?.mode === 'ghost' || snapshot.setup?.showBestGhost || snapshot.setup?.weeklyGhost != null) && snapshot.ghostTime !== undefined
    const openRoute = telemetry.routeKind === 'point-to-point'
    const timeTrial = snapshot.setup?.mode === 'time-trial'
    positionValue.textContent = nearby && !telemetry.positionKnown ? 'LIVE' : ghostRace
      ? formatRaceTime(snapshot.ghostTime ?? 0)
      : timeTrial ? 'SOLO'
      : `${telemetry.position}/${Math.max(telemetry.position, telemetry.vehicleCount)}`
    positionLabel.textContent = nearby ? 'NEARBY' : ghostRace ? (snapshot.setup?.weeklyGhostName ?? 'GHOST TARGET') : timeTrial ? 'TIME TRIAL' : 'POSITION'
    lapValue.textContent = openRoute ? `${Math.round(Math.max(0, Math.min(1, telemetry.routeProgress ?? 0)) * 100)}%` : `${Math.min(telemetry.lap + 1, telemetry.totalLaps)}/${telemetry.totalLaps}`
    timeValue.textContent = formatRaceTime(telemetry.elapsed)
    const bestLap = telemetry.bestLapTime
    lapTimes.textContent = openRoute || bestLap == null || ghostRace ? '' : `BEST ${formatRaceTime(bestLap)}`
    lapTimes.hidden = !lapTimes.textContent
    const split = telemetry.latestSplit
    const splitLabel = split && split.gate === telemetry.finishGate ? (openRoute ? 'FINISH' : `LAP ${split.lap + 1}`) : `CP ${split?.gate ?? ''}`
    splitTime.textContent = split ? `${splitLabel} ${formatRaceTime(split.time)}` : ''
    splitTime.hidden = !splitTime.textContent
    const delta = telemetry.ghostGap
    gap.textContent = ghostRace && delta != null
      ? `GAP ${delta >= 0 ? '+' : '−'}${formatRaceTime(Math.abs(delta))}` : ''
    gap.hidden = !gap.textContent
    const countdownText =
      telemetry.waitingForStart
        ? 'WAIT'
        : telemetry.phase === 'countdown'
          ? String(countdownCue(telemetry.countdown)).toUpperCase()
        : telemetry.phase === 'running' && telemetry.elapsed < 0.7
          ? 'GO'
          : ''
    if (countdownValue.textContent !== countdownText) countdownValue.textContent = countdownText
    countdown.dataset.signal = countdownText === 'GO' ? 'green' : countdownText === '3' ? 'red' : countdownText ? 'yellow' : ''
    countdown.classList.toggle('visible', countdownText !== '')
    if (roundIntro) roundIntro.hidden = telemetry.phase !== 'countdown'
  }
  update(raceSession.snapshot())
  let unsubscribe: Unsubscribe | undefined = raceSession.subscribe(update)

  return {
    element: screen,
    destroy(): void {
      unsubscribe?.()
      unsubscribe = undefined
      steeringBinding.destroy()
      leftBinding.destroy()
      rightBinding.destroy()
      brakeBinding.destroy()
      throttleBinding.destroy()
      boostBinding.destroy()
      unbindLeftKeyboard()
      unbindRightKeyboard()
      unbindBrakeKeyboard()
      unbindThrottleKeyboard()
      unbindBoostKeyboard()
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
      controls.reset()
    },
  }
}
