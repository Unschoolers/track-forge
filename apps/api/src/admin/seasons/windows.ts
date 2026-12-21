import { winterSeason } from '../../../../../src/domain/progression/seasonDefinition.js'
import { isWeeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { activeCupWeek } from '../../cups/cupEffectiveSchedule.js'
import { naturalPartitionedWindow, projectedPartitionedWindow } from '../../cups/cupPartitionCalendar.js'
import { createCupRepository } from '../../cups/cupPartitionRepository.js'
import { readPartitionedCupGate } from '../../cups/cupPartitionSchedule.js'
import type { CupScheduleGuard, CupScheduleTail } from '../../cups/cupScheduleLock.js'
import { cupPartitionId, FIRST_PARTITIONED_CUP_WEEK } from '../../cups/cupStorageLocation.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { requirePartitionSession } from '../../infrastructure/partitionSessionFence.js'

const WEEK_DAYS = 7
const WEEK_MS = WEEK_DAYS * 86_400_000
const WINDOW_COUNT = 26

export interface SeasonWindow { readonly week: number; readonly startsAt: number; readonly endsAt: number }

function forecastFromTail(week: number, tail: CupScheduleTail | undefined): SeasonWindow {
  if (!tail) return { week, ...naturalPartitionedWindow(week) }
  const startsAt = tail.endsAt + ((week - tail.week) / WEEK_DAYS - 1) * WEEK_MS
  return { week, startsAt, endsAt: startsAt + WEEK_MS }
}

async function committedWindow(config: ApiConfig, week: number, tail: CupScheduleTail): Promise<SeasonWindow> {
  const token = await requirePartitionSession(cosmosContainer(config, 'cups'), 'cupId', cupPartitionId(week))
  const gate = await readPartitionedCupGate(createCupRepository(config, week), week, token)
  if (!gate || (week === tail.week && gate.document.effectiveWindow.endsAt !== tail.endsAt))
    throw new Error('Selected Cup differs from the committed calendar.')
  return { week, ...gate.document.effectiveWindow }
}

/** The scheduling lock's tail is authoritative for unpublished weeks. Read
 * committed windows with their own write-region observation under that lock. */
export function lockedSeasonWindows(config: ApiConfig, weeks: readonly number[], guard: CupScheduleGuard): Promise<SeasonWindow[]> {
  const { tail } = guard
  return Promise.all(weeks.map(week => tail && week <= tail.week
    ? committedWindow(config, week, tail) : forecastFromTail(week, tail)))
}

/** Read each selected gate once. Missing gates follow the same successor
 * projection as the Cup calendar. The first projection finds its predecessor. */
export async function seasonWindowsFrom(config: ApiConfig, firstWeek: number, count: number): Promise<readonly SeasonWindow[]> {
  if (!isWeeklyCupId(firstWeek) || firstWeek < FIRST_PARTITIONED_CUP_WEEK ||
    !isWeeklyCupId(firstWeek + (count - 1) * WEEK_DAYS) || count < 1 || count > WINDOW_COUNT)
    throw new Error('Invalid season calendar range.')
  const gates = await Promise.all(Array.from({ length: count }, (_, index) => {
    const week = firstWeek + index * WEEK_DAYS
    return readPartitionedCupGate(createCupRepository(config, week), week)
  }))
  const first = gates[0]?.document.effectiveWindow ?? await projectedPartitionedWindow(config, firstWeek)
  const windows: SeasonWindow[] = [{ week: firstWeek, ...first }]
  for (const [index, gate] of gates.slice(1).entries()) {
    const week = firstWeek + (index + 1) * WEEK_DAYS
    const previous = windows[index]
    if (!previous) throw new Error('Missing season calendar predecessor.')
    const predecessor = gates[index]
    const end = predecessor?.document.outgoingHandoff && !predecessor.document.outgoingHandoff.cascade
      ? naturalPartitionedWindow(week).endsAt : previous.endsAt + WEEK_MS
    windows.push({ week, ...(gate?.document.effectiveWindow ?? { startsAt: previous.endsAt, endsAt: end }) })
  }
  return windows
}

export async function seasonWindows(config: ApiConfig, now: number): Promise<readonly SeasonWindow[]> {
  const lastWinterWeek = winterSeason.weeks.at(-1)
  if (lastWinterWeek === undefined) throw new Error('Missing Winter Cup weeks.')
  const first = now < winterSeason.endsAt ? lastWinterWeek + WEEK_DAYS : await activeCupWeek(config, now)
  return seasonWindowsFrom(config, Math.max(lastWinterWeek + WEEK_DAYS, first), WINDOW_COUNT)
}
