import type { SeasonBackgroundAward, SeasonBackgroundDefinition } from '../../../../src/domain/progression/seasonBackground.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'

interface BackgroundOwnership {
  readonly backgroundAwards?: readonly SeasonBackgroundAward[]
  readonly selectedBackgroundId?: string | null
}

/** One exact art revision is owned once, even when another season awards it. */
export function awardSeasonBackground<T extends BackgroundOwnership>(current: T, definition: SeasonBackgroundDefinition, now: number): T {
  if (current.backgroundAwards?.some(award => award.id === definition.id)) return current
  return { ...current, backgroundAwards: [...(current.backgroundAwards ?? []), { ...definition, acquiredAt: now }] }
}

/** Selection is account-owned and never grants a collectible. */
export function equipSeasonBackground<T extends BackgroundOwnership>(current: T, body: unknown): T {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid background selection.')
  const { backgroundId } = body as Record<string, unknown>
  if (backgroundId !== null && (typeof backgroundId !== 'string' || !current.backgroundAwards?.some(award => award.id === backgroundId)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Season background is not owned.')
  if (current.selectedBackgroundId === backgroundId) return current
  return { ...current, selectedBackgroundId: backgroundId }
}
