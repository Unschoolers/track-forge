import { isCarId, type CarId } from '../../../src/domain/carId.js'

export const MAX_REPLAY_TICKS = 18_000
export const MAX_REPLAY_BYTES = 1_000_000
export const REPLAY_VERSION = 1
export type ReplayControl = readonly [ticks: number, steering: number, throttle: number, braking: 0 | 1, recover: 0 | 1]
export interface ReplaySetup {
  readonly car: CarId
  readonly laps: number
  readonly seed: number
}
export interface ReplayFrame {
  readonly t: number
  readonly x: number
  readonly y: number
  readonly z: number
  readonly angle: number
  readonly structureRunId: string | null
  readonly cut?: boolean
}
export type ReplayOutcome =
  | { readonly finished: false; readonly reason: string }
  | { readonly finished: true; readonly ticks: number; readonly timeMicros: number; readonly frames: readonly ReplayFrame[];
      readonly routeKind: 'circuit' | 'point-to-point'; readonly direction: 'forward' | 'reverse' }

export function validSetup(value: ReplaySetup): boolean {
  return isCarId(value.car) && Number.isSafeInteger(value.laps) && value.laps >= 1 && value.laps <= 5 &&
    Number.isInteger(value.seed) && value.seed >= 0 && value.seed <= 0xffffffff
}

function validControlAxis(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= 1
}

/** Strict, lossless run-length encoding. A recovery is a one-tick edge.
 * No positions, elapsed times, AI controls or physics overrides accepted. */
export function decodeControls(value: unknown): { controls: ReplayControl[]; ticks: number } {
  if (!Array.isArray(value) || !value.length || value.length > MAX_REPLAY_TICKS) throw new Error('Invalid replay controls.')
  let ticks = 0
  const controls: ReplayControl[] = []
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== 5) throw new Error('Invalid replay control shape.')
    const [count, steering, throttle, braking, recover] = row
    if (!Number.isSafeInteger(count) || count < 1 || count > MAX_REPLAY_TICKS ||
        !validControlAxis(steering, -1) || !validControlAxis(throttle, 0) ||
        (braking !== 0 && braking !== 1) || (recover !== 0 && recover !== 1) ||
        (recover === 1 && count !== 1)) throw new Error('Invalid replay control value.')
    ticks += count
    if (ticks > MAX_REPLAY_TICKS) throw new Error('Replay tick budget exceeded.')
    // Normalize segmentation, not the tick values. The same physical inputs
    // produce the same proof digest regardless of run-length representation.
    const previous = controls.at(-1)
    if (previous && previous[4] === 0 && recover === 0 &&
        previous[1] === steering && previous[2] === throttle && previous[3] === braking) {
      controls[controls.length - 1] = [previous[0] + count, steering, throttle, braking, 0]
    } else controls.push([count, steering, throttle, braking, recover])
  }
  return { controls, ticks }
}

/** Versioned Mulberry32 integer arithmetic, identical in JS hosts.
 * Not a cryptographic random generator; server issues the seed with crypto. */
export function replayRandom(seed: number) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid replay seed.')
  let state = seed >>> 0
  return { next(): number {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  } }
}

/** Recording helper preserves every tick; never silently downsample. */
export class ReplayControls {
  private rows: ReplayControl[] = []
  private ticks = 0
  append(steering: number, throttle: number, braking: boolean, recover = false): void {
    const row: ReplayControl = [1, steering, throttle, braking ? 1 : 0, recover ? 1 : 0]
    decodeControls([row])
    if (this.ticks >= MAX_REPLAY_TICKS) throw new Error('Replay tick budget exceeded.')
    const last = this.rows.at(-1)
    if (last && !recover && last[4] === 0 && last[1] === steering && last[2] === throttle && last[3] === row[3]) {
      this.rows[this.rows.length - 1] = [last[0] + 1, steering, throttle, row[3], 0]
    } else this.rows.push(row)
    this.ticks++
  }
  snapshot(): ReplayControl[] { return this.rows.map(row => [...row]) }
}
