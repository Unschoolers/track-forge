import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { publishedSeasons } from './registry.js'

/** A dedicated cascade shortens its predecessor and shifts all successors,
 * including unpublished Cups reserved by a season. */
export async function requireSeasonSafeCupShift(config: ApiConfig, predecessorWeek: number, consistency?: 'current'): Promise<void> {
  const seasons = await publishedSeasons(config, consistency)
  const conflict = seasons.find(season => season.weeks.some(week => week >= predecessorWeek))
  if (conflict) throw new HttpError(HTTP_STATUS.conflict, `This Cup date change would move Cups in ${conflict.title}. Cancel a future season before changing its Cup dates.`)
}
