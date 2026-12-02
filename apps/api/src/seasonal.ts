import { createHash } from 'node:crypto'
import { isCollectibleOutfit } from '../../../src/domain/progression/outfits.js'
import { QUEST_KINDS, type QuestKind, type QuestEvent } from '../../../src/domain/progression/quests.js'
import { HttpError } from './http.js'
import { grantVerifiedOutfit, type PlayerProgress } from './progress.js'

const MAX_EVENTS = 16
const MAX_EVENT_HISTORY = 128
const DAY_MS = 86_400_000
export interface SeasonalEvent {
  readonly id: string
  readonly title: string
  readonly startsAt: number
  readonly endsAt: number
  readonly activity: QuestKind
  readonly target: number
  readonly outfitId: string
}
export interface SeasonalProgress {
  readonly id: string
  readonly fingerprint: string
  readonly count: number
  readonly completed: boolean
  readonly rewardOutfitId?: string
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Server-owned configuration only. An absent or empty catalog offers no events. */
export function readSeasonalCatalog(): SeasonalEvent[] {
  const raw = process.env.TRACKFORGE_EVENT_CATALOG ?? '[]'
  if (raw.length > 16384) throw new Error('Seasonal catalog exceeds size limit.')
  return decodeSeasonalCatalog(JSON.parse(raw))
}

export function decodeSeasonalCatalog(value: unknown): SeasonalEvent[] {
  if (!Array.isArray(value) || value.length > MAX_EVENTS) throw new Error('Invalid seasonal catalog.')
  const ids = new Set<string>()
  return value.map(event => {
    if (!object(event) || typeof event.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(event.id) ||
        ids.has(event.id) || typeof event.title !== 'string' || !event.title.trim() || event.title.length > 80 ||
        typeof event.startsAt !== 'number' || !Number.isSafeInteger(event.startsAt) || event.startsAt < 0 ||
        typeof event.endsAt !== 'number' || !Number.isSafeInteger(event.endsAt) ||
        event.endsAt <= event.startsAt || event.endsAt - event.startsAt > 90 * DAY_MS ||
        typeof event.target !== 'number' || !Number.isSafeInteger(event.target) || event.target < 1 || event.target > 1000 ||
        !QUEST_KINDS.some(kind => kind === event.activity) || !isCollectibleOutfit(event.outfitId)) {
      throw new Error('Invalid seasonal event definition.')
    }
    ids.add(event.id)
    return { id: event.id, title: event.title, startsAt: event.startsAt, endsAt: event.endsAt,
      activity: event.activity as QuestKind, target: event.target, outfitId: event.outfitId }
  })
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
  const kinds: readonly QuestKind[] = activity.kind === 'build' ? ['build'] : activity.activities
  for (const event of catalog) {
    if (occurredAt < event.startsAt || occurredAt >= event.endsAt || !kinds.includes(event.activity)) continue
    const history = next.seasonalProgress ?? []
    const previous = history.find(progress => progress.id === event.id)
    const definition = fingerprint(event)
    if (previous && previous.fingerprint !== definition) throw new Error('Seasonal event definition changed; use a new ID.')
    if (previous?.completed) continue
    if (!previous && history.length >= MAX_EVENT_HISTORY) throw new HttpError(409, 'Seasonal history limit reached.')
    const count = (previous?.count ?? 0) + 1
    const completed = count >= event.target
    const progress: SeasonalProgress = { id: event.id, fingerprint: definition, count, completed, ...(completed ? { rewardOutfitId: event.outfitId } : {}) }
    next = { ...next, seasonalProgress: [...history.filter(entry => entry.id !== event.id), progress] }
    if (completed) next = grantVerifiedOutfit(next, event.outfitId)
  }
  return next
}

