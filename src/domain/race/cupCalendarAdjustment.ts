import { isWeeklyCupId } from './cupLeaderboard.js'
import type { CupEffectiveWindow } from './weeklyCupConfiguration.js'

const DAY = 86400000
const WEEK = 7 * DAY
export const MAX_CALENDAR_ADJUSTMENTS = 64
export const CUP_END_EDIT_BUFFER_MS = 300000
export function canScheduleSeason(season: Pick<CupEffectiveWindow, 'startsAt'>, now: number): boolean {
  return season.startsAt > now + CUP_END_EDIT_BUFFER_MS
}

export interface CupCalendarAdjustment extends CupEffectiveWindow {
  readonly week: number
  readonly revision: string
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function adjustment(value: unknown): CupCalendarAdjustment | undefined {
  if (!record(value)) return
  const { week, revision, startsAt, endsAt } = value
  if (!isWeeklyCupId(week) || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
      typeof startsAt !== 'number' || !Number.isSafeInteger(startsAt) ||
      typeof endsAt !== 'number' || !Number.isSafeInteger(endsAt)) return
  if (startsAt <= 0 || startsAt >= endsAt || endsAt % DAY !== 0 || endsAt - startsAt > 14 * DAY ||
      startsAt > week * DAY || endsAt > (week + 7) * DAY) return
  return { week, revision, startsAt, endsAt }
}

function projectedWindow(anchor: CupCalendarAdjustment, week: number): CupEffectiveWindow {
  if (week === anchor.week) return { startsAt: anchor.startsAt, endsAt: anchor.endsAt }
  const startsAt = anchor.endsAt + (week - anchor.week - 7) * DAY
  return { startsAt, endsAt: startsAt + WEEK }
}

export function decodeCalendarAdjustments(value: unknown): readonly CupCalendarAdjustment[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_CALENDAR_ADJUSTMENTS) return
  const result: CupCalendarAdjustment[] = []
  for (const raw of value) {
    const next = adjustment(raw), prior = result[result.length - 1]
    if (!next || (prior && (next.week <= prior.week || next.startsAt !== projectedWindow(prior, next.week).startsAt))) return
    result.push(next)
  }
  return result
}

export function adjustedCupWindow(adjustments: readonly CupCalendarAdjustment[], week: number): CupEffectiveWindow | undefined {
  const anchor = [...adjustments].reverse().find(item => item.week <= week)
  return anchor ? projectedWindow(anchor, week) : undefined
}
export function adjustedCupWeekAt(adjustments: readonly CupCalendarAdjustment[], now: number): number | undefined {
  const anchor = [...adjustments].reverse().find(item => item.startsAt <= now)
  if (!anchor) return
  return now < anchor.endsAt ? anchor.week : anchor.week + 7 * (1 + Math.floor((now - anchor.endsAt) / WEEK))
}

/** Shorten a still-active Cup, never retroactively close or extend one.
 * Later identities keep their normal seven-day duration. */
export function shortenCupWindow(history: readonly CupCalendarAdjustment[], current: CupCalendarAdjustment,
  endsAt: number, now: number): readonly CupCalendarAdjustment[] | undefined {
  if (!Number.isSafeInteger(now) || now < current.startsAt ||
      current.endsAt <= now + CUP_END_EDIT_BUFFER_MS || endsAt <= now + CUP_END_EDIT_BUFFER_MS ||
      endsAt >= current.endsAt) return
  const next = adjustment({ ...current, endsAt })
  if (!next) return
  const last = history[history.length - 1]
  if (last && current.week < last.week) return
  if (last && current.week === last.week && (last.revision !== current.revision ||
      last.startsAt !== current.startsAt || last.endsAt !== current.endsAt)) return
  return decodeCalendarAdjustments(last?.week === current.week ? [...history.slice(0, -1), next] : [...history, next])
}
