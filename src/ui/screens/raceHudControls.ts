import type { AppSnapshot } from '@/application/appState'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import type { RaceControlsPort } from '@/application/ports/input'
import type { RaceVehicle } from '@/domain/race/raceState'
import { button, createUiSurface, element } from '@/ui/dom'
import { bindRacePointer } from '@/phaser/input/racePointer'
import { setAttributeIfChanged, setDisabledIfChanged, setHiddenIfChanged, setPressedIfChanged, setTextIfChanged } from './raceHudDom'

type Preferences = AppSnapshot['preferences']

export function createRaceHudControls(preferences: Preferences, recoverPlayer: () => void) {
  const controlsBar = element('footer', 'race-controls')
  controlsBar.dataset.layout = preferences.steeringLayout ?? 'drag'
  controlsBar.dataset.hand = preferences.steeringHand ?? 'left'
  controlsBar.dataset.size = preferences.controlSize ?? 'standard'
  const steeringGroup = createUiSurface('div', 'race-steering', 'live')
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
  const recover = button('RECOVER', 'recover', recoverPlayer, 'button recover-button')
  recover.setAttribute('aria-label', 'Recover')
  recover.title = 'Recover'
  const pedals = createUiSurface('div', 'race-pedals', 'live')
  pedals.append(recover, boostControl, brake, throttle)
  const steeringHint = element('div', 'touch-steer-hint', '↔ DRAG TO STEER')
  steeringHint.setAttribute('aria-hidden', 'true')
  steeringGroup.append(steering, steeringHint, steeringButtons)
  controlsBar.append(steeringGroup, pedals)
  return { element: controlsBar, left, right, steering, indicator, brake, throttle, boost, boostControl, boostMeter, boostFill, boostStatus, recover, pedals }
}

type ControlView = ReturnType<typeof createRaceHudControls>

export function updateRaceHudControlAvailability(view: ControlView, preferences: Preferences, snapshot: RaceSessionSnapshot): void {
  const { left, right, throttle, brake, boostControl, pedals } = view
  const paused = snapshot.state?.paused ?? false
  const phase = snapshot.telemetry.phase
  setDisabledIfChanged(left, paused || phase === 'finished')
  setDisabledIfChanged(right, paused || phase === 'finished')
  setDisabledIfChanged(throttle, paused || phase === 'finished')
  setDisabledIfChanged(brake, paused || phase === 'finished')
  const boostPractice = String(snapshot.setup?.mode) === 'boost-practice'
  setHiddenIfChanged(boostControl, !boostPractice)
  setHiddenIfChanged(throttle, preferences.pedalMode !== 'manual')
  pedals.classList.toggle('manual', preferences.pedalMode === 'manual')
}

export function updateRaceHudBoost(view: ControlView, snapshot: RaceSessionSnapshot, player: RaceVehicle | undefined): void {
  const { boost, boostMeter, boostFill, boostStatus } = view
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

/** All focused race buttons share press/release, repeat and blur semantics. */
export function bindRaceButtonKeyboard(target: HTMLButtonElement, setKey: (key: string, pressed: boolean) => void, update: () => void): () => void {
  const change = (event: KeyboardEvent, pressed: boolean): void => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    // A focused control owns its press. A release may clear an earlier global press.
    if (pressed) event.stopPropagation()
    if (pressed && (event.repeat || target.disabled)) return
    setKey(event.key, pressed)
    update()
  }
  const down = (event: KeyboardEvent): void => change(event, true)
  const up = (event: KeyboardEvent): void => change(event, false)
  const blur = (): void => {
    setKey(' ', false)
    setKey('Enter', false)
    update()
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

export function bindRaceHudControls(view: ControlView, controls: RaceControlsPort, sensitivity: () => Preferences['steeringSensitivity']) {
  const { left, right, steering, indicator, brake, throttle, boost } = view
  const updateControls = (): void => {
    const input = controls.snapshot()
    if (Math.abs(input.steering) > .1 && !view.element.hasAttribute('data-steering-learned')) {
      view.element.setAttribute('data-steering-learned', '')
    }
    setAttributeIfChanged(steering, 'aria-valuenow', input.steering.toFixed(2))
    const wheelAngle = `${Math.round(input.steering * 10000) / 100}deg`
    const indicatorTransform = `rotate(${wheelAngle})`
    if (indicator.style.transform !== indicatorTransform) {
      indicator.style.transform = indicatorTransform
      steering.style.setProperty('--wheel-angle', wheelAngle)
    }
    setPressedIfChanged(left, input.steering < 0)
    setPressedIfChanged(right, input.steering > 0)
    setPressedIfChanged(brake, input.braking)
    setPressedIfChanged(throttle, input.throttle > 0)
  }
  const steeringBinding = bindRacePointer(
    steering, 'steering', controls, { onChange: updateControls,
    getSensitivity: sensitivity },
  )
  const leftBinding = bindRacePointer(left, 'left', controls, { onChange: updateControls })
  const rightBinding = bindRacePointer(right, 'right', controls, { onChange: updateControls })
  const brakeBinding = bindRacePointer(brake, 'brake', controls, { onChange: updateControls })
  const throttleBinding = bindRacePointer(throttle, 'throttle', controls, { onChange: updateControls })
  const boostBinding = bindRacePointer(boost, 'boost', controls, { onChange: updateControls })
  const unbindLeftKeyboard = bindRaceButtonKeyboard(left, (key, pressed) => controls.setSteeringButtonKeyboard(-1, key, pressed), updateControls)
  const unbindRightKeyboard = bindRaceButtonKeyboard(right, (key, pressed) => controls.setSteeringButtonKeyboard(1, key, pressed), updateControls)
  const unbindBrakeKeyboard = bindRaceButtonKeyboard(brake, (key, pressed) => controls.setPedalKeyboard('brake', key, pressed), updateControls)
  const unbindThrottleKeyboard = bindRaceButtonKeyboard(throttle, (key, pressed) => controls.setPedalKeyboard('throttle', key, pressed), updateControls)
  const unbindBoostKeyboard = bindRaceButtonKeyboard(boost, (key, pressed) => controls.setBoostKeyboard(key, pressed), updateControls)
  return {
    update: updateControls,
    destroy() {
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
    },
  }
}
