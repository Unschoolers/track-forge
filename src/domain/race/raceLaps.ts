/** Casual circuit length; ranked and official Cup races have separate rules. */
export const RACE_LAP_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const
export type RaceLapCount = typeof RACE_LAP_COUNTS[number]
export const MAX_RACE_LAPS = RACE_LAP_COUNTS[9]

export function isRaceLapCount(value: unknown): value is RaceLapCount {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_RACE_LAPS
}

export function stepRaceLaps(laps: number, direction: -1 | 1): RaceLapCount {
  const next = laps + direction
  if (isRaceLapCount(next)) return next
  return next > MAX_RACE_LAPS ? MAX_RACE_LAPS : 1
}
