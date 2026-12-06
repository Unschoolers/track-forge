import { clamp } from '@/domain/geometry/math'
import type { DriverInput } from '@/domain/race/raceState'
import type { RaceControlsPort } from '@/application/ports/input'

/** Apply a local pedal preference before the input reaches the race engine. */
export function inputForPedals(input: DriverInput, pedalMode: 'auto' | 'manual' | undefined): DriverInput {
  return pedalMode === 'manual' ? input : { ...input, throttle: 1 }
}

/** Full-lock return: 540 ms at rest, 270 ms at the reference speed or faster. */
export const STEERING_RETURN_MS = 540
export const STEERING_RETURN_REFERENCE_SPEED = 300

export function steeringReturnMultiplier(speed: number): number {
  return 1 + clamp(Number.isFinite(speed) ? Math.abs(speed) / STEERING_RETURN_REFERENCE_SPEED : 0, 0, 1)
}

type PointerState =
  | { readonly role: 'steering'; steering: number }
  | { readonly role: 'button'; readonly direction: -1 | 1 }
  | { readonly role: 'brake' }
  | { readonly role: 'throttle' }
  | { readonly role: 'boost' }

export class RaceInputController implements RaceControlsPort {
  private readonly pointers = new Map<number, PointerState>()
  private readonly steeringKeys = new Map<string, -1 | 1>()
  private readonly brakeKeys = new Set<string>()
  private readonly throttleKeys = new Set<string>()
  private readonly boostKeys = new Set<string>()
  private boostRequested = false
  private activeSteeringPointer: number | undefined
  private releasedSteering: { readonly angle: number; readonly at: number; readonly multiplier: number } | undefined

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly vehicleSpeed: () => number = () => 0,
  ) {}
  private readonly resetListeners = new Set<() => void>()

  snapshot(): DriverInput {
    const activePointer = this.activeSteeringPointer === undefined
      ? undefined
      : this.pointers.get(this.activeSteeringPointer)
    return {
      steering: activePointer?.role === 'steering'
        ? activePointer.steering
        : this.keyboardDirection() || this.returningSteering(),
      throttle: this.throttleKeys.size > 0 ||
        [...this.pointers.values()].some((pointer) => pointer.role === 'throttle') ? 1 : 0,
      braking:
        this.brakeKeys.size > 0 ||
        [...this.pointers.values()].some((pointer) => pointer.role === 'brake'),
    }
  }

  private returningSteering(): number {
    const release = this.releasedSteering
    if (!release) return 0
    const at = Math.max(release.at, this.now())
    const elapsed = at - release.at
    // A damped, angle-dependent centering rate, with a small centering assist
    // so it reaches exactly zero. The analytic step is independent of sampling rate.
    const remaining = Math.max(0, (1 + Math.abs(release.angle)) *
      2 ** (-elapsed * release.multiplier / STEERING_RETURN_MS) - 1)
    if (remaining <= 1e-9) {
      this.releasedSteering = undefined
      return 0
    }
    const angle = Math.sign(release.angle) * remaining
    // Integrate the previously observed rate before applying the new speed.
    // Changing speed cannot retroactively change the angle already travelled.
    this.releasedSteering = { angle, at, multiplier: steeringReturnMultiplier(this.vehicleSpeed()) }
    return angle
  }

  private keyboardDirection(): number {
    // Most recently pressed direction wins; releasing it restores the held key.
    return [...this.steeringKeys.values()].at(-1) ?? 0
  }

  setKeyboard(key: string, pressed: boolean): void {
    const normalized = key.toLowerCase()
    if (normalized === 'shift') this.setBoostKeyboard(normalized, pressed)
    if (['arrowleft', 'arrowright', 'a', 'd'].includes(normalized)) {
      this.steeringKeys.delete(normalized)
      if (pressed) {
        this.releasedSteering = undefined
        this.steeringKeys.set(normalized, normalized === 'arrowleft' || normalized === 'a' ? -1 : 1)
      }
    }
    if ([' ', 'arrowdown', 's'].includes(normalized)) {
      if (pressed) this.brakeKeys.add(normalized)
      else this.brakeKeys.delete(normalized)
    }
    if (['arrowup', 'w'].includes(normalized)) {
      if (pressed) this.throttleKeys.add(normalized)
      else this.throttleKeys.delete(normalized)
    }
  }

  setPedalKeyboard(pedal: 'brake' | 'throttle', key: string, pressed: boolean): void {
    const keys = pedal === 'brake' ? this.brakeKeys : this.throttleKeys
    const name = `pedal:${key}`
    if (pressed) keys.add(name)
    else keys.delete(name)
  }

  consumeBoostRequest(): boolean {
    const requested = this.boostRequested
    this.boostRequested = false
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
    this.releasedSteering = undefined
    this.pointers.set(id, { role: 'button', direction })
    this.steeringKeys.set(`pointer:${id}`, direction)
  }

  setSteeringButtonKeyboard(direction: -1 | 1, key: string, pressed: boolean): void {
    const name = `button:${direction}:${key}`
    this.steeringKeys.delete(name)
    if (pressed) {
      this.releasedSteering = undefined
      this.steeringKeys.set(name, direction)
    }
  }

  beginSteering(id: number, steering: number): number {
    const first = this.activeSteeringPointer === undefined
    const angle = first && steering === 0 ? this.returningSteering() : clamp(steering, -1, 1)
    this.releasedSteering = undefined
    this.pointers.set(id, { role: 'steering', steering: angle })
    if (first) this.activeSteeringPointer = id
    return angle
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

  endPointer(id: number, springReturn = false): void {
    const released = this.pointers.get(id)
    this.pointers.delete(id)
    this.steeringKeys.delete(`pointer:${id}`)
    if (this.activeSteeringPointer === id) {
      this.activeSteeringPointer = [...this.pointers.entries()]
        .find(([, pointer]) => pointer.role === 'steering')?.[0]
      if (this.activeSteeringPointer === undefined && springReturn && released?.role === 'steering' &&
          released.steering !== 0 && this.steeringKeys.size === 0) {
        this.releasedSteering = { angle: released.steering, at: this.now(), multiplier: steeringReturnMultiplier(this.vehicleSpeed()) }
      } else this.releasedSteering = undefined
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
    this.releasedSteering = undefined
    this.steeringKeys.clear()
    this.brakeKeys.clear()
    this.throttleKeys.clear()
    this.boostKeys.clear()
    this.boostRequested = false
    for (const listener of this.resetListeners) listener()
  }
}
