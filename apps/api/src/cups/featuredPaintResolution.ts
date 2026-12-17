import { featuredPaintCar } from '../../../../src/domain/progression/carPaint.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import type { CarId } from '../../../../src/domain/carId.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'

/** The same authoritative weekly car controls Cup admission and boosted
 * paint drops. Pre-Cup historical quests retain their legacy rotation. */
export async function resolveFeaturedPaintCar(config: ApiConfig, now: number): Promise<CarId> {
  const week = periodIds(now).weekly
  if (!isWeeklyCupId(week)) return featuredPaintCar(week)
  const active = await activeCupWeek(config, now)
  // Paint quests are not competitive Cup admission. Keep the bundled rotation
  // while the new epoch has no published competition.
  if (usesCupPartition(active)) return featuredPaintCar(active)
  const selection = await resolveCupConfiguration(config, active)
  return (await withEffectiveCupWindow(config, selection)).snapshot.car
}
