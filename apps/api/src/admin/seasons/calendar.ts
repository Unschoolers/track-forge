import type { SeasonDefinition } from '../../../../../src/domain/progression/seasonDefinition.js'
import { winterSeason } from '../../../../../src/domain/progression/seasonDefinition.js'
import type { CupScheduleGuard } from '../../cups/cupScheduleLock.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { lockedSeasonWindows } from './windows.js'

function invalidWindow(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Select consecutive Cups and use their current effective opening and closing times.')
}

/** Recheck the authoritative Cup calendar at publication, including forecasts
 * for weeks whose automatic Cup has yet to be selected. */
export async function requireSeasonCalendar(config: ApiConfig, season: SeasonDefinition, guard: CupScheduleGuard): Promise<void> {
  const firstWeek = season.weeks[0]
  const lastWinterWeek = winterSeason.weeks.at(-1)
  if (firstWeek === undefined || lastWinterWeek === undefined || firstWeek <= lastWinterWeek) return invalidWindow()
  const windows = await lockedSeasonWindows(config, season.weeks, guard)
  const first = windows[0]
  const last = windows.at(-1)
  if (!first || !last || first.startsAt !== season.startsAt || last.endsAt !== season.endsAt ||
    windows.some((window, index) => window.week !== season.weeks[index] ||
      (index > 0 && windows[index - 1]?.endsAt !== window.startsAt))) invalidWindow()
}
