/** Only newly frozen, elapsed-time race boards opt into exact totals. */
export type CupTiming = 'microseconds'

const MICROS_PER_MS = 1000
const MAX_FROZEN_TIME_MS = 14_400_000

/** Reverse the single division used by the indexed millisecond ordering key. */
export function cupTimeMicros(timeMs: number): number {
  return Math.round(timeMs * MICROS_PER_MS)
}

export function validCupElapsedMs(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value <= MAX_FROZEN_TIME_MS &&
    cupTimeMicros(value) / MICROS_PER_MS === value
}

export function matchesCupDisplayTime(micros: unknown, timeMs: number): micros is number {
  return typeof micros === 'number' && Number.isSafeInteger(micros) && micros > 0 &&
    Math.max(1, Math.round(micros / MICROS_PER_MS)) === timeMs
}
