import { featuredPaintCar } from '../../../src/domain/progression/carPaint.js'
import { periodIds } from '../../../src/domain/progression/quests.js'
import { isWeeklyCupId } from '../../../src/domain/race/cupLeaderboard.js'
import type { CarId } from '../../../src/domain/carId.js'
import type { ApiConfig } from './config.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'

/** The same authoritative weekly car controls Cup admission and boosted
 * paint drops. Pre-Cup historical quests retain their legacy rotation. */
export async function resolveFeaturedPaintCar(config: ApiConfig, now: number): Promise<CarId> {
  const week = periodIds(now).weekly
  return isWeeklyCupId(week) ? (await resolveCupConfiguration(config, week)).snapshot.car : featuredPaintCar(week)
}
