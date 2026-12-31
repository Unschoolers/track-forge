import { isMixedDriftSeconds, MIXED_DRIFT_INDEX } from './mixedCup.js'
import { isCarId, type CarId } from '../carId.js'
import { MAX_CUP_ROUNDS } from './cupLineup.js'
import { MAX_CUP_ROUND_LAPS } from './cupRoundSettings.js'
import { isLightingMode, type LightingMode } from './ghostRaceConditions.js'
import { isRaceLapCount } from './raceLaps.js'
import { isWeatherId, type WeatherId } from './weather.js'
import { PLAYER_ATTRIBUTES } from './playerStatAllocation.js'
import { createPlayerTuning, type PlayerTuning } from './playerTuningContract.js'
export type { PlayerTuning } from './playerTuningContract.js'

export const MAX_REPLAY_TICKS = 18_000
export const CUP_REPLAY_TRACK_LIMITS = { length: 40_000, cells: 8_000 } as const
export const MAX_REPLAY_BYTES = 1_000_000
export const REPLAY_VERSION = 1
const CUP_CONTEXT_FIELDS = { race: 5, drift: 6 } as const
const TUNING_FIELD_COUNT = 2
const REPLAY_SETUP_FIELD_COUNTS = { ranked: 3, cup: 4, tunedCup: 5 } as const
export type ReplayControl = readonly [ticks: number, steering: number, throttle: number, braking: 0 | 1, recover: 0 | 1]
/** Trusted official Cup identity; never supplied by the player proof envelope. */
export interface CupReplayContext {
  readonly attemptId: string
  readonly revision: string
  readonly roundIndex: number
  readonly lighting: LightingMode
  readonly weather: WeatherId
  readonly driftSeconds?: number
}
export interface ReplaySetup {
  readonly car: CarId
  readonly laps: number
  readonly seed: number
  readonly cup?: CupReplayContext
  /** Present only on server-issued Cup sessions that permit tuning. */
  readonly playerTuning?: PlayerTuning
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
  | { readonly finished: true; readonly driftPoints?: number; readonly ticks: number; readonly timeMicros: number; readonly frames: readonly ReplayFrame[];
      readonly routeKind: 'circuit' | 'point-to-point'; readonly direction: 'forward' | 'reverse' }

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validCupContextFields(row: Record<string, unknown>): boolean {
  const count = Object.keys(row).length
  if (!Object.hasOwn(row, 'driftSeconds')) return count === CUP_CONTEXT_FIELDS.race
  return count === CUP_CONTEXT_FIELDS.drift && row.roundIndex === MIXED_DRIFT_INDEX && isMixedDriftSeconds(row.driftSeconds)
}

function validCupRoundIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < MAX_CUP_ROUNDS
}

export function decodeCupReplayContext(value: unknown): CupReplayContext | undefined {
  if (!object(value) || !validCupContextFields(value) ||
      typeof value.attemptId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.attemptId) ||
      typeof value.revision !== 'string' || !/^[a-f0-9]{64}$/.test(value.revision) ||
      !validCupRoundIndex(value.roundIndex) ||
      !isLightingMode(value.lighting) || !isWeatherId(value.weather)) return undefined
  return { attemptId: value.attemptId, revision: value.revision, roundIndex: value.roundIndex,
    lighting: value.lighting, weather: value.weather,
    ...(isMixedDriftSeconds(value.driftSeconds) ? { driftSeconds: value.driftSeconds } : {}) }
}

/** Decode one immutable build; reject malformed input and extra fields. */
export function decodeCupPlayerTuning(value: unknown): PlayerTuning | undefined {
  if (!object(value) || Object.keys(value).length !== TUNING_FIELD_COUNT || !Object.hasOwn(value, 'revision') || !Object.hasOwn(value, 'allocation')) return undefined
  try { return createPlayerTuning(value) } catch { return undefined }
}

export function sameCupPlayerTuning(left: PlayerTuning | undefined, right: PlayerTuning | undefined): boolean {
  if (!left || !right) return left === right
  return left.revision === right.revision && PLAYER_ATTRIBUTES.every(attribute => left.allocation[attribute] === right.allocation[attribute])
}

/** The legacy ranked setup stays limited to five laps. Cup setup uses the
 * shared authoring lap limit and the same tick and proof-size budgets. */
export function decodeReplaySetup(value: unknown): ReplaySetup | undefined {
  if (!object(value) || !isCarId(value.car) || !isRaceLapCount(value.laps) ||
      typeof value.seed !== 'number' || !Number.isInteger(value.seed) || value.seed < 0 || value.seed > 0xffffffff) return undefined
  const setup = { car: value.car, laps: value.laps, seed: value.seed }
  if (!Object.hasOwn(value, 'cup')) return Object.keys(value).length === REPLAY_SETUP_FIELD_COUNTS.ranked && value.laps <= 5 ? setup : undefined
  return decodeCupSetup(value, setup)
}

function decodeCupSetup(value: Record<string, unknown>, setup: ReplaySetup): ReplaySetup | undefined {
  const cup = decodeCupReplayContext(value.cup)
  if (!cup || setup.laps > MAX_CUP_ROUND_LAPS) return undefined
  if (!Object.hasOwn(value, 'playerTuning')) return Object.keys(value).length === REPLAY_SETUP_FIELD_COUNTS.cup ? { ...setup, cup } : undefined
  if (cup.driftSeconds !== undefined) return undefined
  const playerTuning = decodeCupPlayerTuning(value.playerTuning)
  return playerTuning && Object.keys(value).length === REPLAY_SETUP_FIELD_COUNTS.tunedCup ? { ...setup, cup, playerTuning } : undefined
}

export function validSetup(value: ReplaySetup): boolean {
  return decodeReplaySetup(value) !== undefined
}

function validControlAxis(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= 1
}

function decodeControlRow(row: unknown): ReplayControl {
  if (!Array.isArray(row) || row.length !== 5) throw new Error('Invalid replay control shape.')
  const [count, steering, throttle, braking, recover] = row
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_REPLAY_TICKS ||
      !validControlAxis(steering, -1) || !validControlAxis(throttle, 0) ||
      (braking !== 0 && braking !== 1) || (recover !== 0 && recover !== 1) ||
      (recover === 1 && count !== 1)) throw new Error('Invalid replay control value.')
  return [count, steering, throttle, braking, recover]
}

/** The recorder and proof decoder must produce the same canonical segmentation. */
function appendControlRow(controls: ReplayControl[], row: ReplayControl): void {
  const [count, steering, throttle, braking, recover] = row
  const previous = controls.at(-1)
  if (previous && previous[4] === 0 && recover === 0 &&
      previous[1] === steering && previous[2] === throttle && previous[3] === braking) {
    controls[controls.length - 1] = [previous[0] + count, steering, throttle, braking, 0]
  } else controls.push(row)
}

/** Strict, lossless run-length encoding. A recovery is a one-tick edge.
 * No positions, elapsed times, AI controls or physics overrides accepted. */
export function decodeControls(value: unknown): { controls: ReplayControl[]; ticks: number } {
  if (!Array.isArray(value) || !value.length || value.length > MAX_REPLAY_TICKS) throw new Error('Invalid replay controls.')
  let ticks = 0
  const controls: ReplayControl[] = []
  for (const row of value) {
    const control = decodeControlRow(row)
    ticks += control[0]
    if (ticks > MAX_REPLAY_TICKS) throw new Error('Replay tick budget exceeded.')
    appendControlRow(controls, control)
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
    const control = decodeControlRow(row)
    if (this.ticks >= MAX_REPLAY_TICKS) throw new Error('Replay tick budget exceeded.')
    appendControlRow(this.rows, control)
    this.ticks++
  }
  snapshot(): ReplayControl[] { return this.rows.map(row => [...row]) }
}
