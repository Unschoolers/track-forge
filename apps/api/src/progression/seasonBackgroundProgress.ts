import type { SeasonBackgroundDefinition } from '../../../../src/domain/progression/seasonBackground.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { activeSeasonBackgroundReward } from '../admin/seasons/backgroundReward.js'
import type { PlayerProgress } from './progress.js'
import { changeProgress, type StoredProgress } from './repository.js'

/** Only server-resolved definitions enter ownership. Existing awards remain pinned. */
export function awardSeasonBackground(current: PlayerProgress, definition: SeasonBackgroundDefinition, now: number): PlayerProgress {
  if (current.backgroundAwards?.some(award => award.seasonId === definition.seasonId)) return current
  return { ...current, backgroundAwards: [...(current.backgroundAwards ?? []), { ...definition, acquiredAt: now }] }
}

/** A returning account receives the same permanent welcome collectible on its next inventory sync. */
export async function syncSeasonBackground(config: ApiConfig, current: StoredProgress | null, now: number): Promise<PlayerProgress | null> {
  if (!current) return null
  const definition = await activeSeasonBackgroundReward(config, now)
  if (!definition || current.backgroundAwards?.some(award => award.seasonId === definition.seasonId)) return current
  return changeProgress(config, current.userId, progress => awardSeasonBackground(progress, definition, now), undefined, now)
}

/** Selection is account-owned and never grants a collectible. */
export function equipSeasonBackground(current: PlayerProgress, body: unknown): PlayerProgress {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid background selection.')
  const { seasonId } = body as Record<string, unknown>
  if (seasonId !== null && (typeof seasonId !== 'string' || !current.backgroundAwards?.some(award => award.seasonId === seasonId)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Season background is not owned.')
  if (current.selectedBackgroundSeasonId === seasonId) return current
  return { ...current, selectedBackgroundSeasonId: seasonId }
}
