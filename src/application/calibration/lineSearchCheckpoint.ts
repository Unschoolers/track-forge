import {
  type DriftLineInput, type DriftLinePedals, MAX_DRIFT_LINE_INPUTS, validDriftLineInput,
} from '@/domain/race/driftLineEvidence'
import { MAX_REPLAY_TICKS } from '@/domain/race/replayContract'
import { type LineEdit, MAX_DRAWS_PER_ATTEMPT, MAX_LINE_ATTEMPTS, MAX_LINE_EDIT_DURATION, type SearchCheckpoint } from './lineSearch'

type RaceCorrection = Omit<LineEdit, 'branch'>

export interface RaceLineSeed {
  readonly ticks: number
  readonly timeMicros: number | null
  readonly edits: readonly RaceCorrection[]
}

export function saveRaceLineSeed(ticks: number, timeMicros: number | null, corrections: ReadonlyMap<number, LineEdit>): RaceLineSeed {
  const edits: RaceCorrection[] = []
  const ordered = [...corrections.entries()].sort(([left], [right]) => left - right)
  for (const [tick, { channel, delta }] of ordered) {
    const previous = edits.at(-1)
    if (previous?.end === tick && previous.channel === channel && previous.delta === delta) {
      edits[edits.length - 1] = { ...previous, end: tick + 1 }
    } else {
      edits.push({ start: tick, end: tick + 1, channel, delta })
    }
  }
  return { ticks, timeMicros, edits }
}

export function restoreRaceCorrections({ edits }: RaceLineSeed): ReadonlyMap<number, LineEdit> {
  const corrections = new Map<number, LineEdit>()
  for (const edit of edits) {
    const correction = { ...edit, branch: false }
    for (let tick = edit.start; tick < edit.end; tick++) corrections.set(tick, correction)
  }
  return corrections
}

// Preserve the exact steering and the requested pedals at every tick.
const INPUT_BYTES = Float64Array.BYTES_PER_ELEMENT + Uint8Array.BYTES_PER_ELEMENT
const ACCELERATOR_BIT = 1
const BRAKE_BIT = 2
const STOPPED_BIT = 4
const MAX_FLAG_BITS = ACCELERATOR_BIT | BRAKE_BIT | STOPPED_BIT
const LITTLE_ENDIAN = true
const BASE64_BLOCK_CHARS = 4
const BASE64_BLOCK_BYTES = 3
const BASE64_CHARS_PER_TICK = INPUT_BYTES * BASE64_BLOCK_CHARS / BASE64_BLOCK_BYTES
const MAX_BASE64_LENGTH = (MAX_DRIFT_LINE_INPUTS + 1) * BASE64_CHARS_PER_TICK

interface DriftLineTape {
  readonly inputs: readonly DriftLineInput[]
  readonly stoppedOn?: DriftLineInput
}

export function saveDriftLineSeed({ inputs, stoppedOn }: DriftLineTape): string {
  const tape = stoppedOn ? [...inputs, stoppedOn] : inputs
  const bytes = new Uint8Array(tape.length * INPUT_BYTES)
  const view = new DataView(bytes.buffer)
  for (const [tick, [steering, throttle, braking]] of tape.entries()) {
    const offset = tick * INPUT_BYTES
    view.setFloat64(offset, steering, LITTLE_ENDIAN)
    const stopped = stoppedOn && tick === inputs.length
    bytes[offset + Float64Array.BYTES_PER_ELEMENT] = throttle | (braking ? BRAKE_BIT : 0) | (stopped ? STOPPED_BIT : 0)
  }
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function restoreDriftLineInputs(seed: string, pedals: DriftLinePedals): DriftLineTape {
  if (!isDriftLineSeed(seed)) throw new Error('Invalid Drift line seed')
  const bytes = Uint8Array.from(atob(seed), character => character.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const inputs: DriftLineInput[] = []
  for (let offset = 0; offset < bytes.length; offset += INPUT_BYTES) {
    const flags = view.getUint8(offset + Float64Array.BYTES_PER_ELEMENT)
    const input = [view.getFloat64(offset, LITTLE_ENDIAN), flags & ACCELERATOR_BIT, Boolean(flags & BRAKE_BIT)]
    if (flags > MAX_FLAG_BITS || !validDriftLineInput(input, pedals)) throw new Error('Invalid Drift line seed input')
    if (flags & STOPPED_BIT) {
      if (offset + INPUT_BYTES !== bytes.length) throw new Error('Drift line seed continued past invalid input')
      return { inputs, stoppedOn: input }
    }
    inputs.push(input)
  }
  if (inputs.length > MAX_DRIFT_LINE_INPUTS) throw new Error('Drift line seed exceeds replay budget')
  return { inputs }
}

export function isDriftLineSeed(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_BASE64_LENGTH && value.length % BASE64_CHARS_PER_TICK === 0 && !/[^A-Za-z0-9+/]/.test(value)
}

export function isCheckpointRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isBoundedInteger(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum
}

export function isTarget(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
}

function isRaceCorrection(value: unknown): value is RaceCorrection {
  if (!isCheckpointRecord(value) || !isBoundedInteger(value.start, MAX_REPLAY_TICKS + MAX_LINE_EDIT_DURATION) ||
      !isBoundedInteger(value.end, MAX_REPLAY_TICKS + MAX_LINE_EDIT_DURATION) || value.end <= value.start) return false
  if (value.channel !== 'steering' && value.channel !== 'brake' && value.channel !== 'power') return false
  return typeof value.delta === 'number' && Number.isFinite(value.delta) && Math.abs(value.delta) <= 1
}

export function isRaceLineSeed(value: unknown): value is RaceLineSeed {
  if (!isCheckpointRecord(value) || !isBoundedInteger(value.ticks, MAX_REPLAY_TICKS) || !isTarget(value.timeMicros) || !Array.isArray(value.edits)) return false
  if (value.edits.length > MAX_REPLAY_TICKS || !value.edits.every(isRaceCorrection)) return false
  let end = 0
  for (const edit of value.edits) {
    if (edit.start < end) return false
    end = edit.end
  }
  return true
}

export function isSearchCheckpoint<S>(value: unknown, isSeed: (seed: unknown) => seed is S): value is SearchCheckpoint<S> {
  if (!isCheckpointRecord(value) || !isBoundedInteger(value.attempts, MAX_LINE_ATTEMPTS) ||
      !isBoundedInteger(value.draws, value.attempts * MAX_DRAWS_PER_ATTEMPT) || !isTarget(value.seedValue)) return false
  if (value.best !== null && !isSeed(value.best)) return false
  return value.frontier === null ? value.best !== null : isSeed(value.frontier)
}
