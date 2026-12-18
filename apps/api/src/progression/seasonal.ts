import { HTTP_STATUS } from '../http/httpStatus.js'
import { createHash } from 'node:crypto'
import type { QuestEvent } from '../../../../src/domain/progression/quests.js'
import type { SeasonalQuestDefinition } from '../../../../src/domain/progression/seasonalFeature.js'
import { advanceSeasonalQuestCount, decodeSeasonalQuestFeatures, seasonalQuestMatchesActivity, seasonalAvatarReward } from '../../../../src/domain/progression/seasonalQuest.js'
import { HttpError } from '../http/http.js'
import { grantVerifiedOutfit, type PlayerProgress } from './progress.js'

const MAX_EVENT_HISTORY = 128
export type SeasonalEvent = SeasonalQuestDefinition
import type { SeasonalProgress } from './seasonalProgress.js'
export type { SeasonalProgress } from './seasonalProgress.js'

/** Server-owned configuration only. An absent or empty catalog offers no events. */
export function readSeasonalGiftFeatures() {
  const raw = process.env.TRACKFORGE_EVENT_CATALOG ?? '[]'
  if (raw.length > 16384) throw new Error('Seasonal catalog exceeds size limit.')
  return decodeSeasonalQuestFeatures(JSON.parse(raw))
}
export function readSeasonalCatalog(): SeasonalEvent[] {
  return readSeasonalGiftFeatures().map(feature => feature.definition)
}
export function decodeSeasonalCatalog(value: unknown): SeasonalEvent[] {
  return decodeSeasonalQuestFeatures(value).map(feature => feature.definition)
}

function fingerprint(event: SeasonalEvent): string {
  return createHash('sha256').update(JSON.stringify([event.id, event.startsAt, event.endsAt, event.activity, event.target, event.outfitId])).digest('hex')
}

export function seasonalStatus(current: PlayerProgress | null, catalog: readonly SeasonalEvent[], now: number) {
  return catalog.filter(event => now >= event.startsAt && now < event.endsAt).map(event => {
    const saved = current?.seasonalProgress?.find(progress => progress.id === event.id)
    if (saved && saved.fingerprint !== fingerprint(event)) throw new Error('Seasonal event definition changed; use a new ID.')
    return { ...event, count: saved?.count ?? 0, completed: saved?.completed ?? false,
      owned: current?.ownedOutfits.includes(event.outfitId) ?? false }
  })
}

/** Called only after independent server verification. Completion grants an outfit
 * automatically, without an expiring redemption step or client-provided reward. */
export function advanceSeasonal(current: PlayerProgress, catalog: readonly SeasonalEvent[], occurredAt: number, activity: QuestEvent): PlayerProgress {
  let next = current
  for (const event of catalog) {
    if (!seasonalQuestMatchesActivity(event, occurredAt, activity)) continue
    const history = next.seasonalProgress ?? []
    const previous = history.find(progress => progress.id === event.id)
    const definition = fingerprint(event)
    if (previous && previous.fingerprint !== definition) throw new Error('Seasonal event definition changed; use a new ID.')
    if (previous?.completed) continue
    if (!previous && history.length >= MAX_EVENT_HISTORY) throw new HttpError(HTTP_STATUS.conflict, 'Seasonal history limit reached.')
    const count = advanceSeasonalQuestCount(event, previous?.count ?? 0, occurredAt, activity)
    const completed = count >= event.target
    const progress: SeasonalProgress = { id: event.id, fingerprint: definition, count, completed, ...(completed ? { rewardOutfitId: event.outfitId, avatarReward: seasonalAvatarReward(event) } : {}) }
    next = { ...next, seasonalProgress: [...history.filter(entry => entry.id !== event.id), progress] }
    if (completed) next = grantVerifiedOutfit(next, event.outfitId)
  }
  return next
}


