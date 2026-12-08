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
import { bindRacePointer } from '@/phaser/input/racePointer'
import { driftCue } from '@/ui/screens/driftCue'
import { createRaceMinimap } from '@/ui/components/raceMinimap'
import { upcomingRaceTurnCue } from '@/ui/components/raceTurnCue'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { RaceVehicle } from '@/domain/race/raceState'
import { RaceHudAnnouncements } from '@/ui/screens/raceHudAnnouncements'

function setTextIfChanged(node: Node & { textContent: string | null }, value: string): void {
  if (node.textContent !== value) node.textContent = value
}

function setAttributeIfChanged(node: Element, name: string, value: string): void {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value)
}

function setHiddenIfChanged(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden
}

function setDisabledIfChanged(node: HTMLButtonElement, disabled: boolean): void {
  if (node.disabled !== disabled) node.disabled = disabled
}

function setPressedIfChanged(node: HTMLElement, pressed: boolean): void {
  if (node.classList.contains('pressed') !== pressed) node.classList.toggle('pressed', pressed)
}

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
  const fps = element('span', 'race-fps', '— FPS')
  fps.setAttribute('aria-label', 'Frames per second')
  fps.hidden = true
  const position = element('div', 'hud-card race-position')
  const positionValue = element('strong', 'hud-value', '1/4')
  positionValue.dataset.racePosition = ''
  const positionLabel = element('span', 'label', 'POSITION')
  position.append(positionValue, positionLabel)
  if (raceSession.snapshot().setup?.previewSkin) position.append(element('span', 'label', 'ADMIN PREVIEW'))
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
  lap.append(fps)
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
  steeringThumb.setAttribute('aria-hidden', 'true')
  const wheel = element('span', 'steering-wheel')
  wheel.setAttribute('aria-hidden', 'true')
  wheel.append(steeringThumb, element('span', 'steering-wheel-spokes'), element('span', 'steering-wheel-hub'))
  const indicator = element('span', 'steering-wheel-indicator')
  indicator.setAttribute('aria-hidden', 'true')
  indicator.append(element('span', 'steering-wheel-dot'))
  steering.append(element('span', 'steering-wheel-center'), wheel, indicator)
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
    setAttributeIfChanged(steering, 'aria-valuenow', input.steering.toFixed(2))
    const indicatorTransform = `rotate(${Math.round(input.steering * 10000) / 100}deg)`
    if (indicator.style.transform !== indicatorTransform) indicator.style.transform = indicatorTransform
    setPressedIfChanged(left, input.steering < 0)
    setPressedIfChanged(right, input.steering > 0)
    setPressedIfChanged(brake, input.braking)
    setPressedIfChanged(throttle, input.throttle > 0)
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
    update(raceSession.snapshot())
  }
  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibility)

  const announcements = new RaceHudAnnouncements()
  let lastRunId = raceSession.snapshot().runId
  let previousPaused: boolean | undefined
  let previousPhase: RaceSessionSnapshot['telemetry']['phase'] | undefined
  let fpsAnimationFrame: number | undefined
  let fpsWindowStartedAt: number | undefined
  let fpsFrames = 0
  let fpsActive = false
  const stopFpsSampling = (): void => {
    if (fpsAnimationFrame !== undefined) window.cancelAnimationFrame(fpsAnimationFrame)
    fpsAnimationFrame = undefined
    fpsWindowStartedAt = undefined
    fpsFrames = 0
  }
  const sampleFps = (frameTime: number): void => {
    fpsAnimationFrame = undefined
    if (!fpsActive) return
    if (fpsWindowStartedAt === undefined) fpsWindowStartedAt = frameTime
    else {
      fpsFrames += 1
      const elapsed = frameTime - fpsWindowStartedAt
      if (elapsed >= 1000) {
        setTextIfChanged(fps, `${Math.round(fpsFrames * 1000 / elapsed)} FPS`)
        fpsWindowStartedAt = frameTime
        fpsFrames = 0
      }
    }
    fpsAnimationFrame = window.requestAnimationFrame(sampleFps)
  }
  let cuePath: RoadPath | undefined
  let cueIndex = -1
  let cueReversed = false
  const announce = (announcement: NonNullable<ReturnType<RaceHudAnnouncements['update']>>): void => {
    setAttributeIfChanged(raceBanner, 'data-kind', announcement.kind)
    // Fresh children restart the one-shot motion even for quick consecutive passes.
    raceBanner.replaceChildren(
      element('span', 'race-event-kicker', announcement.label),
      element('strong', 'race-event-title', announcement.title),
      element('span', 'race-event-detail', announcement.detail),
    )
  }
  const renderRacePosition = (snapshot: RaceSessionSnapshot): void => {
    const { setup, telemetry } = snapshot
    const mode = setup?.mode
    const nearby = mode === 'nearby'
    const ghostRace = (mode === 'ghost' || setup?.showBestGhost || setup?.weeklyGhost != null) && snapshot.ghostTime !== undefined
    const timeTrial = mode === 'time-trial'
    setTextIfChanged(positionValue, nearby && !telemetry.positionKnown ? 'LIVE' : ghostRace
      ? formatRaceTime(snapshot.ghostTime ?? 0)
      : timeTrial ? 'SOLO'
      : `${telemetry.position}/${Math.max(telemetry.position, telemetry.vehicleCount)}`)
    setTextIfChanged(positionLabel, nearby ? 'NEARBY' : ghostRace ? (setup?.weeklyGhostName ?? 'GHOST TARGET') : timeTrial ? 'TIME TRIAL' : 'POSITION')
    const delta = telemetry.ghostGap
    setTextIfChanged(gap, ghostRace && delta != null
      ? `GAP ${delta >= 0 ? '+' : '−'}${formatRaceTime(Math.abs(delta))}` : '')
    setHiddenIfChanged(gap, !gap.textContent)
  }
  const renderRaceTiming = (snapshot: RaceSessionSnapshot): void => {
    const { setup, telemetry } = snapshot
    const openRoute = telemetry.routeKind === 'point-to-point'
    const mode = setup?.mode
    const ghostRace = (mode === 'ghost' || setup?.showBestGhost || setup?.weeklyGhost != null) && snapshot.ghostTime !== undefined
    setTextIfChanged(lapValue, openRoute ? `${Math.round(Math.max(0, Math.min(1, telemetry.routeProgress ?? 0)) * 100)}%` : `${Math.min(telemetry.lap + 1, telemetry.totalLaps)}/${telemetry.totalLaps}`)
    setTextIfChanged(timeValue, formatRaceTime(telemetry.elapsed))
    const bestLap = telemetry.bestLapTime
    setTextIfChanged(lapTimes, openRoute || bestLap == null || ghostRace ? '' : `BEST ${formatRaceTime(bestLap)}`)
    setHiddenIfChanged(lapTimes, !lapTimes.textContent)
    const split = telemetry.latestSplit
    const splitLabel = split && split.gate === telemetry.finishGate ? (openRoute ? 'FINISH' : `LAP ${split.lap + 1}`) : `CP ${split?.gate ?? ''}`
    setTextIfChanged(splitTime, split ? `${splitLabel} ${formatRaceTime(split.time)}` : '')
    setHiddenIfChanged(splitTime, !splitTime.textContent)
  }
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
  const updateControlAvailability = (snapshot: RaceSessionSnapshot): void => {
    const paused = snapshot.state?.paused ?? false
    const phase = snapshot.telemetry.phase
    setDisabledIfChanged(left, paused || phase === 'finished')
    setDisabledIfChanged(right, paused || phase === 'finished')
    setDisabledIfChanged(throttle, paused || phase === 'finished')
    setDisabledIfChanged(brake, paused || phase === 'finished')
    const boostPractice = String(snapshot.setup?.mode) === 'boost-practice'
    setHiddenIfChanged(boostControl, !boostPractice)
    setHiddenIfChanged(throttle, state.preferences.pedalMode !== 'manual')
    pedals.classList.toggle('manual', state.preferences.pedalMode === 'manual')
  }
  const updateCheckpointWarning = (snapshot: RaceSessionSnapshot): void => {
    const missed = snapshot.state?.missedCheckpoint
    const visible = Boolean(missed && snapshot.telemetry.phase === 'running' && !snapshot.state?.paused)
    setHiddenIfChanged(checkpointWarning, !visible)
    setDisabledIfChanged(resetNow, !visible)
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
  const updateTurnCue = (snapshot: RaceSessionSnapshot, player: RaceVehicle | undefined): void => {
    const path = snapshot.state?.path
    const index = player?.pathIndex ?? -1
    const reversed = snapshot.state?.reversed ?? false
    if (path === cuePath && index === cueIndex && reversed === cueReversed) return
    cuePath = path
    cueIndex = index
    cueReversed = reversed
    const cue = path && player ? upcomingRaceTurnCue(path, index, reversed) : null
    setHiddenIfChanged(turnCue, !cue)
    setTextIfChanged(turnCue, cue?.direction === 'left' ? '↰' : cue?.direction === 'right' ? '↱' : '')
    if (cue) setAttributeIfChanged(turnCue, 'aria-label', `Turn ${cue.direction} ahead`)
    else if (turnCue.hasAttribute('aria-label')) turnCue.removeAttribute('aria-label')
  }
  const updateBoost = (snapshot: RaceSessionSnapshot, player: RaceVehicle | undefined): void => {
    const boostPractice = String(snapshot.setup?.mode) === 'boost-practice'
    const boostSnapshot = player?.driftBoost
    setDisabledIfChanged(boost, !boostPractice || snapshot.state?.paused === true ||
      snapshot.telemetry.phase !== 'running' || boostSnapshot?.phase !== 'ready')
    if (!boostPractice) return
    const boostPhase = boostSnapshot?.phase ?? 'charging'
    const boostCharge = Math.max(0, Math.min(1, boostSnapshot?.charge ?? 0))
    const chargePercent = Math.round(boostCharge * 100)
    setAttributeIfChanged(boostMeter, 'aria-valuenow', String(chargePercent))
    setAttributeIfChanged(boostMeter, 'aria-valuetext', boostPhase === 'ready'
      ? 'Ready' : `${chargePercent} percent charged`)
    setAttributeIfChanged(boostMeter, 'data-phase', boostPhase)
    const fillTransform = `scaleX(${boostCharge})`
    if (boostFill.style.transform !== fillTransform) boostFill.style.transform = fillTransform
    setTextIfChanged(boostStatus, boostPhase === 'active' ? 'BOOST ACTIVE' :
      boostPhase === 'ready' ? 'BOOST READY' :
        boostPhase === 'returning' ? 'RETURNING' : `CHARGING ${chargePercent}%`)
  }
  const updateDriftCue = (snapshot: RaceSessionSnapshot, player: RaceVehicle | undefined): void => {
    const cue = driftCue(player, snapshot.telemetry.phase, snapshot.state?.paused ?? false)
    setTextIfChanged(slide, cue ?? '')
    slide.classList.toggle('visible', cue !== null)
  }
  const updateAnnouncement = (snapshot: RaceSessionSnapshot, now: number): void => {
    const announcement = announcements.update(snapshot, now)
    if (announcement) announce(announcement)
    const racing = snapshot.telemetry.phase === 'running' && snapshot.state?.paused !== true && snapshot.telemetry.elapsed >= 0.7
    const checkpointHasPriority = !checkpointWarning.hidden
    const showBanner = racing && announcements.isActive(now) && !checkpointHasPriority
    setHiddenIfChanged(raceBanner, checkpointHasPriority)
    raceBanner.classList.toggle('visible', showBanner)
    if ((!racing || !announcements.isActive(now)) && raceBanner.childNodes.length > 0) raceBanner.replaceChildren()
  }
  const updateFpsSampling = (phase: RaceSessionSnapshot['telemetry']['phase'], paused: boolean): void => {
    const showFps = state.preferences.showFps === true
    const shouldSampleFps = showFps && phase === 'running' && !paused && !document.hidden
    setHiddenIfChanged(fps, !shouldSampleFps)
    if (shouldSampleFps !== fpsActive) {
      fpsActive = shouldSampleFps
      stopFpsSampling()
      if (fpsActive) {
        setTextIfChanged(fps, '… FPS')
        fpsAnimationFrame = window.requestAnimationFrame(sampleFps)
      }
    }
  }
  const update = (snapshot: RaceSessionSnapshot): void => {
    if (snapshot.runId !== lastRunId) {
      lastRunId = snapshot.runId
      announcements.reset()
    }
    const paused = snapshot.state?.paused ?? false
    const phase = snapshot.telemetry.phase
    updateFpsSampling(phase, paused)
    if ((previousPaused !== undefined && paused !== previousPaused) ||
      (previousPhase !== undefined && phase !== previousPhase && (phase === 'finished' || previousPhase === 'finished'))) {
      controls.reset()
    }
    previousPaused = paused
    previousPhase = phase
    updateControlAvailability(snapshot)
    updateControls()
    setDisabledIfChanged(recover, snapshot.state?.phase !== 'running' || snapshot.state.paused ||
      manualRecoveryTicksRemaining(snapshot.state.vehicles.find(vehicle => vehicle.player), snapshot.state.tick) > 0)
    updateCheckpointWarning(snapshot)
    const player = snapshot.state?.vehicles.find(vehicle => vehicle.player)
    minimap.update(snapshot, snapshot.setup?.mode === 'nearby' ? raceSession.nearbyGhosts?.() ?? [] : [])
    updateTurnCue(snapshot, player)
    updateBoost(snapshot, player)
    updateDriftCue(snapshot, player)
    const now = performance.now()
    updateAnnouncement(snapshot, now)
    renderRacePosition(snapshot)
    renderRaceTiming(snapshot)
    renderCountdown(snapshot)
  }
  update(raceSession.snapshot())
  let unsubscribe: Unsubscribe | undefined = raceSession.subscribe(update)

  return {
    element: screen,
    destroy(): void {
      unsubscribe?.()
      unsubscribe = undefined
      fpsActive = false
      stopFpsSampling()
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
