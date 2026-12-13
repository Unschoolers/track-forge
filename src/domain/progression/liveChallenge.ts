import { isCarId, type CarId } from '../carId.js'
import { isPaintColor, type PaintColor } from './carPaint.js'

export interface LiveChallenge {
  readonly objective: 'finish' | 'win'
  readonly car: CarId | null
  readonly target: number
  readonly durationHours: number
  readonly rewardColor: PaintColor
  readonly rewardCount: number
}

export const RED_FURY_CHALLENGE_ID = 'red-fury-finish-10'

/** Shared default used by live-event authoring and the read-only Feature Lab preview. */
export const RED_FURY_CHALLENGE: LiveChallenge = Object.freeze({
  objective: 'finish',
  car: 'red',
  target: 10,
  durationHours: 72,
  rewardColor: 'gold',
  rewardCount: 1,
})

export interface LiveEvent {
  readonly id: string
  readonly title: string
  readonly startsAt: number
  readonly challenge: LiveChallenge
}

export interface LiveEventProgress extends LiveEvent {
  readonly count: number
  readonly claimed: boolean
}

const HOUR_MS = 3_600_000
export const CLAIM_GRACE_MS = 48 * HOUR_MS

export function eventEndsAt(event: LiveEvent): number {
  return event.startsAt + event.challenge.durationHours * HOUR_MS
}

function positiveInteger(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max
}

export function decodeLiveChallenge(value: unknown): LiveChallenge | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { objective, car, target, durationHours, rewardColor, rewardCount } = value as Record<string, unknown>
  if (objective !== 'finish' && objective !== 'win') return null
  if (car !== null && !isCarId(car)) return null
  if (!positiveInteger(target, 100) || !positiveInteger(durationHours, 720)) return null
  if (!isPaintColor(rewardColor) || !positiveInteger(rewardCount, 100)) return null
  return { objective, car, target, durationHours, rewardColor, rewardCount }
}
