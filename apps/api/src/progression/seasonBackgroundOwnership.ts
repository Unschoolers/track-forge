import { seasonBackgroundDefinition, type SeasonBackgroundAward, type SeasonBackgroundDefinition } from '../../../../src/domain/progression/seasonBackground.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'

interface BackgroundOwnership {
  readonly backgroundAwards?: readonly SeasonBackgroundAward[]
  readonly selectedBackgroundId?: string | null
}

const WINTER_WELCOME = seasonBackgroundDefinition(winterSeason)

export function isIncorrectWinterWelcome(award: SeasonBackgroundAward): boolean {
  // Built-in Winter contains no explicit background reward slots.
  return award.seasonId === winterSeason.id && award.id !== WINTER_WELCOME.id
}

/** Replace the erroneous automatic welcome, retaining first acquisition and equipped state. */
export function correctWinterWelcome<T extends BackgroundOwnership>(current: T): T {
  const awards = current.backgroundAwards ?? []
  const previous = awards.find(isIncorrectWinterWelcome)
  if (!previous) return current
  const existing = awards.find(award => award.id === WINTER_WELCOME.id)
  const corrected = existing && existing.acquiredAt <= previous.acquiredAt ? existing : { ...WINTER_WELCOME, acquiredAt: previous.acquiredAt }
  const remaining = awards.filter(award => !isIncorrectWinterWelcome(award) && award.id !== corrected.id)
  const selected = awards.some(award => isIncorrectWinterWelcome(award) && award.id === current.selectedBackgroundId)
    ? corrected.id : current.selectedBackgroundId
  return { ...current, backgroundAwards: [...remaining, corrected], ...(selected === undefined ? {} : { selectedBackgroundId: selected }) }
}

/** One exact art revision is owned once, even when another season awards it. */
export function awardSeasonBackground<T extends BackgroundOwnership>(current: T, definition: SeasonBackgroundDefinition, now: number): T {
  const corrected = correctWinterWelcome(current)
  if (corrected.backgroundAwards?.some(award => award.id === definition.id)) return corrected
  return { ...corrected, backgroundAwards: [...(corrected.backgroundAwards ?? []), { ...definition, acquiredAt: now }] }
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
