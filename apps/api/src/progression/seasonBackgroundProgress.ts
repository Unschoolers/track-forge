import type { ApiConfig } from '../infrastructure/config.js'
import { activeSeasonBackgroundReward } from '../admin/seasons/backgroundReward.js'
import type { PlayerProgress } from './progress.js'
import { changeProgress, type StoredProgress } from './repository.js'
import { awardSeasonBackground } from './seasonBackgroundOwnership.js'

/** A returning account receives the pinned welcome collectible on its next eligible sync. */
export async function syncSeasonBackground(config: ApiConfig, current: StoredProgress | null, now: number): Promise<PlayerProgress | null> {
  if (!current) return null
  const definition = await activeSeasonBackgroundReward(config, now)
  if (!definition || current.backgroundAwards?.some(award => award.id === definition.id)) return current
  return changeProgress(config, current.userId, progress => awardSeasonBackground(progress, definition, now), undefined, now)
}
