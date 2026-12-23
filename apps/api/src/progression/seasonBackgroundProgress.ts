import type { ApiConfig } from '../infrastructure/config.js'
import { activeSeasonBackgroundReward } from '../admin/seasons/backgroundReward.js'
import type { PlayerProgress } from './progress.js'
import { changeProgress } from './repository.js'
import { awardSeasonBackground, correctWinterWelcome } from './seasonBackgroundOwnership.js'

/** Repair an existing Winter award at any time; grant new welcomes only while active. */
export async function syncSeasonBackground(config: ApiConfig, current: PlayerProgress | null, now: number): Promise<PlayerProgress | null> {
  if (!current) return null
  const definition = await activeSeasonBackgroundReward(config, now)
  const update = (progress: PlayerProgress) => definition ? awardSeasonBackground(progress, definition, now) : correctWinterWelcome(progress)
  if (update(current) === current) return current
  return changeProgress(config, current.userId, update, undefined, now)
}
