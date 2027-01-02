import { clamp } from '@/domain/geometry/math'
import type { DriverInput } from '@/domain/race/raceState'
import { DEFAULT_BINDINGS, keyboardAction, type DriveAction, type DriverBindings } from '@/application/controls/driverBindings'
import type { RaceControlsPort, RaceDriverAction } from '@/application/ports/input'
import { canRequestManualRecovery } from '@/application/race/manualRecoveryAvailability'
import { racePedalMode } from '@/application/race/pedalMode'
import type { AppSnapshot } from '@/application/appState'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import type { SceneControllerPort } from '@/phaser/sceneControllerPort'

/** Apply a local pedal preference before the input reaches the race engine. */
export function inputForPedals(input: DriverInput, pedalMode: 'auto' | 'manual' | undefined): DriverInput {
  return pedalMode === 'manual' ? input : { ...input, throttle: 1 }
}

/** Consume each button edge once, retaining a pending boost until a simulation tick runs. */
export function inputForRaceFrame(
  controls: RaceControlsPort, app: AppSnapshot, race: RaceSessionSnapshot, boostPending: boolean,
): DriverInput {
  const requested = controls.consumeBoostRequest()
  if (app.paused) return { steering: 0, throttle: 0, braking: false }
  const pedals = racePedalMode(app.preferences.pedalMode, race.setup?.party?.state.mode)
  const input = inputForPedals(controls.snapshot(), pedals)
  if (race.setup?.mode !== 'boost-practice' || race.state?.paused || race.state?.phase !== 'running') return input
  return { ...input, boostRequested: requested || boostPending }
}

type PointerState =
  | { readonly role: 'steering'; steering: number }
  | { readonly role: 'button'; readonly direction: -1 | 1 }
  | { readonly role: 'brake' }
  | { readonly role: 'throttle' }
  | { readonly role: 'boost' }

type DriveGamepad = Pick<Gamepad, 'axes' | 'buttons'>

const GAMEPAD_STEERING_DEADZONE = 0.14
// Keep analog samples at two decimal places before they enter race recordings.
const GAMEPAD_INPUT_STEPS = 100
const NEUTRAL_GAMEPAD: DriverInput = { steering: 0, throttle: 0, braking: false }

function roundGamepadInput(value: number): number {
  return Math.round(value * GAMEPAD_INPUT_STEPS) / GAMEPAD_INPUT_STEPS
}

function gamepadSteering(pad: DriveGamepad, bindings: DriverBindings['gamepad']): number {
  const left = pad.buttons[bindings.left]?.pressed
  const right = pad.buttons[bindings.right]?.pressed
  if (left || right) return Number(!!right) - Number(!!left)
  const axis = pad.axes[0] ?? 0
  if (!Number.isFinite(axis)) return 0
  const magnitude = clamp((Math.abs(axis) - GAMEPAD_STEERING_DEADZONE) / (1 - GAMEPAD_STEERING_DEADZONE), 0, 1)
  return Math.sign(axis) * roundGamepadInput(magnitude) || 0
}

function gamepadThrottle(button: GamepadButton | undefined): number {
  const value = button?.value ?? 0
  return Number.isFinite(value) ? roundGamepadInput(clamp(value, 0, 1)) : 0
}

export class RaceInputController implements RaceControlsPort {
  private readonly pointers = new Map<number, PointerState>()
  private readonly heldKeyboardActions = new Map<string, DriveAction>()
  private readonly steeringKeys = new Map<string, -1 | 1>()
  private readonly brakeKeys = new Set<string>()
  private readonly throttleKeys = new Set<string>()
  private readonly boostKeys = new Set<string>()
  private boostRequested = false
  private gamepadInput = NEUTRAL_GAMEPAD
  private gamepadBoostRequested = false
  private activeSteeringPointer: number | undefined
  private readonly resetListeners = new Set<() => void>()
  private readonly driverActionListeners = new Set<(action: RaceDriverAction) => void>()

  constructor(private readonly getBindings: () => DriverBindings = () => DEFAULT_BINDINGS) {}

  snapshot(): DriverInput {
    const activePointer = this.activeSteeringPointer === undefined
      ? undefined
      : this.pointers.get(this.activeSteeringPointer)
    return {
      steering: activePointer?.role === 'steering'
        ? activePointer.steering
        : this.keyboardDirection() ?? this.gamepadInput.steering,
      throttle: this.throttleKeys.size > 0 ||
        [...this.pointers.values()].some((pointer) => pointer.role === 'throttle') ? 1 : this.gamepadInput.throttle,
      braking:
        this.gamepadInput.braking || this.brakeKeys.size > 0 ||
        [...this.pointers.values()].some((pointer) => pointer.role === 'brake'),
    }
  }

  private keyboardDirection(): number | undefined {
    // Most recently pressed direction wins; releasing it restores the held key.
    return [...this.steeringKeys.values()].at(-1)
  }

  setKeyboard(key: string, pressed: boolean, repeat = false, code = ''): boolean {
    const name = code || key.toLowerCase()
    if (!pressed) {
      const held = this.heldKeyboardActions.get(name)
      if (held === undefined) return false
      this.heldKeyboardActions.delete(name)
      this.applyKeyboardAction(held, name, false)
      return true
    }
    const action = keyboardAction(this.getBindings(), key)
    if (action === undefined) return false
    if (!repeat && !this.heldKeyboardActions.has(name)) {
      this.heldKeyboardActions.set(name, action)
      this.applyKeyboardAction(action, name, true)
    }
    return true
  }

  private applyKeyboardAction(action: DriveAction, key: string, pressed: boolean): void {
    switch (action) {
      case 'left':
      case 'right':
        this.setSteeringKey(key, action === 'left' ? -1 : 1, pressed)
        break
      case 'throttle':
      case 'brake':
        this.setPedalKey(action, key, pressed)
        break
      case 'boost':
        this.setBoostKeyboard(key, pressed)
        break
      case 'pause':
      case 'recover':
        if (pressed) this.emitDriverAction(action)
    }
  }

  onDriverAction(listener: (action: RaceDriverAction) => void): () => void {
    this.driverActionListeners.add(listener)
    return () => { this.driverActionListeners.delete(listener) }
  }

  private emitDriverAction(action: RaceDriverAction): void {
    for (const listener of this.driverActionListeners) listener(action)
  }

  /** Accept a standard-layout sample and the new button edge reported by the poller. */
  setGamepad(pad: DriveGamepad | undefined, pressed: number | undefined): void {
    if (!pad) {
      this.gamepadInput = NEUTRAL_GAMEPAD
      this.gamepadBoostRequested = false
      return
    }
    const { gamepad } = this.getBindings()
    this.gamepadInput = {
      steering: gamepadSteering(pad, gamepad),
      throttle: gamepadThrottle(pad.buttons[gamepad.throttle]),
      braking: pad.buttons[gamepad.brake]?.pressed ?? false,
    }
    if (pressed === gamepad.boost) this.gamepadBoostRequested = true
    if (pressed === gamepad.pause) this.emitDriverAction('pause')
    if (pressed === gamepad.recover) this.emitDriverAction('recover')
  }

  setPedalKeyboard(pedal: 'brake' | 'throttle', key: string, pressed: boolean): void {
    this.setPedalKey(pedal, `pedal:${key}`, pressed)
  }

  private setPedalKey(pedal: 'brake' | 'throttle', key: string, pressed: boolean): void {
    const keys = pedal === 'brake' ? this.brakeKeys : this.throttleKeys
    if (pressed) keys.add(key)
    else keys.delete(key)
  }

  consumeBoostRequest(): boolean {
    const requested = this.boostRequested || this.gamepadBoostRequested
    this.boostRequested = false
    this.gamepadBoostRequested = false
    return requested
  }

  private requestBoostOnRise(wasHeld: boolean): void {
    if (!wasHeld) this.boostRequested = true
  }

  beginBoost(id: number): void {
    const wasHeld = this.boostKeys.size > 0 || [...this.pointers.values()].some((pointer) => pointer.role === 'boost')
    this.pointers.set(id, { role: 'boost' })
    this.requestBoostOnRise(wasHeld)
  }

  setBoostKeyboard(key: string, pressed: boolean): void {
    const wasHeld = this.boostKeys.size > 0 || [...this.pointers.values()].some((pointer) => pointer.role === 'boost')
    if (pressed) this.boostKeys.add(key)
    else this.boostKeys.delete(key)
    if (pressed) this.requestBoostOnRise(wasHeld)
  }

  beginSteeringButton(id: number, direction: -1 | 1): void {
    this.pointers.set(id, { role: 'button', direction })
    this.steeringKeys.set(`pointer:${id}`, direction)
  }

  setSteeringButtonKeyboard(direction: -1 | 1, key: string, pressed: boolean): void {
    this.setSteeringKey(`button:${direction}:${key}`, direction, pressed)
  }

  private setSteeringKey(key: string, direction: -1 | 1, pressed: boolean): void {
    this.steeringKeys.delete(key)
    if (pressed) this.steeringKeys.set(key, direction)
  }

  beginSteering(id: number, steering: number): void {
    this.pointers.set(id, { role: 'steering', steering: clamp(steering, -1, 1) })
    if (this.activeSteeringPointer === undefined) this.activeSteeringPointer = id
  }

  updateSteering(id: number, steering: number): void {
    const pointer = this.pointers.get(id)
    if (pointer?.role === 'steering') pointer.steering = clamp(steering, -1, 1)
  }

  beginBrake(id: number): void {
    this.pointers.set(id, { role: 'brake' })
  }

  beginThrottle(id: number): void {
    this.pointers.set(id, { role: 'throttle' })
  }

  endPointer(id: number): void {
    this.pointers.delete(id)
    this.steeringKeys.delete(`pointer:${id}`)
    if (this.activeSteeringPointer === id) {
      this.activeSteeringPointer = [...this.pointers.entries()]
        .find(([, pointer]) => pointer.role === 'steering')?.[0]
    }
  }

  onReset(listener: () => void): () => void {
    this.resetListeners.add(listener)
    return () => {
      this.resetListeners.delete(listener)
    }
  }

  reset(): void {
    this.pointers.clear()
    this.activeSteeringPointer = undefined
    this.heldKeyboardActions.clear()
    this.steeringKeys.clear()
    this.brakeKeys.clear()
    this.throttleKeys.clear()
    this.boostKeys.clear()
    this.boostRequested = false
    this.setGamepad(undefined, undefined)
    for (const listener of this.resetListeners) listener()
  }
}

const EDITABLE_TARGET = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

function isUiKeyboardInput(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return true
  if (event.key === 'Tab' || event.key === 'Enter') return true
  const target = event.target
  return target instanceof Element && (!!target.closest(EDITABLE_TARGET) ||
    (event.key === ' ' && !!target.closest('button, [role="button"]')))
}

export function bindRaceDriverInput(
  controls: RaceControlsPort,
  controller: Pick<SceneControllerPort, 'snapshot' | 'dispatch'>,
  session: Pick<RaceSessionPort, 'snapshot' | 'resetPlayer'>,
  onReset: () => void,
): () => void {
  function drivingIsOpen(): boolean {
    const app = controller.snapshot()
    const race = session.snapshot().state
    return app.mode === 'race' && app.overlay.type === 'none' && !app.paused &&
      !!race && !race.paused && race.phase !== 'finished'
  }
  function keydown(event: KeyboardEvent): void {
    if (isUiKeyboardInput(event) || !drivingIsOpen()) return
    if (controls.setKeyboard(event.key, true, event.repeat, event.code)) event.preventDefault()
  }
  function keyup(event: KeyboardEvent): void {
    controls.setKeyboard(event.key, false, false, event.code)
  }
  const unbindAction = controls.onDriverAction(action => {
    if (!drivingIsOpen()) return
    if (action === 'pause') {
      controller.dispatch({ type: controller.snapshot().previewOrigin === 'editor' ? 'exit-editor-test-drive' : 'pause-race' })
    } else if (canRequestManualRecovery(session.snapshot())) {
      controls.reset()
      session.resetPlayer()
    }
  })
  const unbindReset = controls.onReset(onReset)
  window.addEventListener('keydown', keydown)
  window.addEventListener('keyup', keyup)
  return () => {
    window.removeEventListener('keydown', keydown)
    window.removeEventListener('keyup', keyup)
    unbindAction()
    unbindReset()
  }
}
