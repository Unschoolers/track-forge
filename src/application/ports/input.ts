import type { DriverInput } from '@/domain/race/raceState'

export interface RaceControlsPort {
  snapshot(): DriverInput
  setKeyboard(key: string, pressed: boolean): void
  setPedalKeyboard(pedal: 'brake' | 'throttle', key: string, pressed: boolean): void
  /** Queue one activation edge for the next simulation input sample. */
  consumeBoostRequest(): boolean
  beginSteeringButton(pointerId: number, direction: -1 | 1): void
  setSteeringButtonKeyboard(direction: -1 | 1, key: string, pressed: boolean): void
  /** The returned angle, when provided, is the position caught by the new drag. */
  beginSteering(pointerId: number, normalizedSteering: number): number | undefined
  updateSteering(pointerId: number, normalizedSteering: number): void
  beginBrake(pointerId: number): void
  beginThrottle(pointerId: number): void
  beginBoost(pointerId: number): void
  setBoostKeyboard(key: string, pressed: boolean): void
  /** Normal drag release may return progressively; cancellation clears immediately. */
  endPointer(pointerId: number, springReturn?: boolean): void
  /** Release any captured pointers when the shared input is reset. */
  onReset(listener: () => void): () => void
  reset(): void
}
