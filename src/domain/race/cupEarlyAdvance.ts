import { isWeeklyCupId } from './cupLeaderboard.js'
import type { WeeklyCupConfiguration } from './weeklyCupConfiguration.js'

// Verified by the protected Play release promotion against the signed build source.
export const CUP_ADVANCE_CLIENT_CONTRACT = 1

type Selection = Pick<WeeklyCupConfiguration, 'revision' | 'snapshot'>

export interface CupScheduleSlot {
  readonly week: number
  readonly revision: string
  readonly startsAt: number
  readonly endsAt: number
}

/** Scheduling metadata is separate from the immutable practiced ruleset. */
export interface EarlyCupAdvance {
  readonly schemaVersion: 1
  readonly previous: CupScheduleSlot
  readonly next: CupScheduleSlot
}

function slot(selection: Selection, startsAt: number, endsAt: number): CupScheduleSlot {
  return { week: selection.snapshot.week, revision: selection.revision, startsAt, endsAt }
}

function validSelection(selection: Selection): boolean {
  return isWeeklyCupId(selection.snapshot.week) && /^[a-f0-9]{64}$/.test(selection.revision)
}

/** Plan an adjacent-week advance. The server supplies the actual commit time;
 * the previously selected ruleset, leaderboard identity and future end date stay intact.
 * The caller must authorize and serialize admission before committing anything. */
export function planEarlyCupAdvance(current: Selection, next: Selection, now: number): EarlyCupAdvance | undefined {
  const before = current.snapshot, after = next.snapshot
  if (!validSelection(current) || !validSelection(next) || after.week !== before.week + 7 ||
      before.endsAt !== after.startsAt || !Number.isSafeInteger(now) ||
      now <= before.startsAt || now >= before.endsAt) return undefined
  return {
    schemaVersion: 1,
    previous: slot(current, before.startsAt, now),
    next: slot(next, now, after.endsAt),
  }
}

/** Half-open intervals prevent both Cups admitting results at the cutoff. */
export function cupScheduleContains(slot: CupScheduleSlot, now: number): boolean {
  return Number.isSafeInteger(now) && now >= slot.startsAt && now < slot.endsAt
}

/** Effective calendar arithmetic is deliberately separate from nominal Cup IDs.
 * The first successor may be short or long; all subsequent slots last seven days.
 * This is a proposed schedule until an authoritative lifecycle transaction commits it. */
export const CUP_CALENDAR_DAY_MS = 86_400_000
const WEEK_MS = 7 * CUP_CALENDAR_DAY_MS
export interface FlexibleCupCalendar {
  readonly previous: CupScheduleSlot
  readonly next: CupScheduleSlot
}
type ScheduledSelection = Selection & Pick<WeeklyCupConfiguration, 'effectiveWindow'>

export function planFlexibleCupAdvance(current: ScheduledSelection, next: ScheduledSelection, now: number,
  nextEndsAt: number): FlexibleCupCalendar | undefined {
  const before = current.effectiveWindow ?? current.snapshot
  const after = next.effectiveWindow ?? next.snapshot
  if (!validSelection(current) || !validSelection(next) || next.snapshot.week !== current.snapshot.week + 7 ||
      before.endsAt !== after.startsAt || !Number.isSafeInteger(now) || !Number.isSafeInteger(nextEndsAt)) return
  if (now <= before.startsAt || now >= before.endsAt || nextEndsAt <= now ||
      nextEndsAt % CUP_CALENDAR_DAY_MS !== 0) return
  return { previous: slot(current, before.startsAt, now), next: slot(next, now, nextEndsAt) }
}

export function shiftedCupWindow(calendar: FlexibleCupCalendar, week: number): { startsAt: number; endsAt: number } | undefined {
  if (!isWeeklyCupId(week) || week < calendar.previous.week) return
  if (week === calendar.previous.week) return { startsAt: calendar.previous.startsAt, endsAt: calendar.previous.endsAt }
  if (week === calendar.next.week) return { startsAt: calendar.next.startsAt, endsAt: calendar.next.endsAt }
  const startsAt = calendar.next.endsAt + (week - calendar.next.week - 7) * CUP_CALENDAR_DAY_MS
  return { startsAt, endsAt: startsAt + WEEK_MS }
}

export function shiftedCupWeekAt(calendar: FlexibleCupCalendar, now: number): number | undefined {
  if (!Number.isSafeInteger(now) || now < calendar.previous.startsAt) return
  if (now < calendar.previous.endsAt) return calendar.previous.week
  if (now < calendar.next.endsAt) return calendar.next.week
  return calendar.next.week + 7 * (1 + Math.floor((now - calendar.next.endsAt) / WEEK_MS))
}
