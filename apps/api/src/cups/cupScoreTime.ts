import { cupTimeMicros, validCupElapsedMs, type CupTiming } from '../../../../src/domain/race/cupTiming.js'

export function validStoredCupTime(timeMs: unknown, timing: CupTiming | undefined): timeMs is number {
  if (timing === 'microseconds') return validCupElapsedMs(timeMs)
  return timing === undefined && typeof timeMs === 'number' && Number.isSafeInteger(timeMs) && timeMs > 0
}

export function publicCupTime(timeMs: number, timing: CupTiming | undefined) {
  if (timing === undefined) return { timeMs }
  if (!validStoredCupTime(timeMs, timing)) throw new Error('Invalid Cup elapsed time.')
  return { timeMs: Math.max(1, Math.round(timeMs)), timeMicros: cupTimeMicros(timeMs) }
}
