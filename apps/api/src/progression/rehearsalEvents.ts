import { announcementId } from '../../../../src/domain/progression/inbox.js'
import { CLAIM_GRACE_MS, eventEndsAt, type LiveEvent } from '../../../../src/domain/progression/liveChallenge.js'
import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { createRewardGrant, type RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { eligibleChallengeAnnouncements } from '../admin/adminInboxStore.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { advanceLiveEventProgress, claimLiveEvent, liveEventStatus } from './liveChallengeProgress.js'
import type { PlayerProgress } from './progress.js'
import { prepareScopedPaintChange } from './repository.js'
import { advanceSeasonal, readSeasonalCatalog, seasonalStatus, type SeasonalEvent } from './seasonal.js'
import type { VerifiedActivity } from './verifiedActivity.js'

interface RehearsalEventState {
  readonly progress: PlayerProgress
  readonly transactions: readonly PaintTransaction[]
}

export interface RehearsalEvents {
  readonly catalog: readonly SeasonalEvent[]
  readonly events: readonly LiveEvent[]
}

/** Read the same server definitions and player-specific audience as live play.
 * The caller must already have authorized the owner and active run. */
export async function loadRehearsalEvents(config: ApiConfig, userId: string, now: number, includeLiveEvents = true): Promise<RehearsalEvents> {
  const catalog = readSeasonalCatalog()
  const events = includeLiveEvents ? await eligibleChallengeAnnouncements(config, userId, now) : []
  return { catalog, events }
}

/** Called with the same validated activity accepted by the normal economy. */
export function advanceRehearsalEvents(progress: PlayerProgress, context: RehearsalEvents,
  activity: VerifiedActivity, now: number): PlayerProgress {
  const seasonal = advanceSeasonal(progress, context.catalog, activity.occurredAt, activity.event)
  return advanceLiveEventProgress(seasonal, context.events, activity, now)
}

export function rehearsalEventStatus(run: RehearsalEventState, context: RehearsalEvents, now: number) {
  return { events: seasonalStatus(run.progress, context.catalog, now),
    liveEvents: liveEventStatus(run.progress, context.events) }
}

/** The receipt and wallet change remain inside the run. Replays return the
 * original receipt even after the claim window closes. */
export function claimRehearsalEvent<T extends RehearsalEventState>(run: T, eventId: string, events: readonly LiveEvent[], now: number): T {
  if (!announcementId(eventId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid live event ID.')
  const sourceId = `event:${eventId}`
  const existing = run.transactions.find(transaction => transaction.id === `paint:${sourceId}`)
  if (existing) {
    if (existing.type !== 'live-event-reward' || existing.sourceId !== sourceId)
      throw new HttpError(HTTP_STATUS.conflict, 'Live event receipt mismatch.')
    return run
  }
  const event = events.find(candidate => candidate.id === eventId)
  if (!event) throw new HttpError(HTTP_STATUS.notFound, 'Live event unavailable.')
  if (now < event.startsAt || now > eventEndsAt(event) + CLAIM_GRACE_MS)
    throw new HttpError(HTTP_STATUS.conflict, 'Live event claim window expired.')
  const change = prepareScopedPaintChange(run.progress, claimLiveEvent(run.progress, event), now,
    { type: 'live-event-reward', sourceId })
  const transaction = change.transaction
  if (!transaction || transaction.delta[event.challenge.rewardColor] !== event.challenge.rewardCount ||
      Object.keys(transaction.delta).length !== 1 || !liveEventStatus(change.progress, [event])[0]?.claimed)
    throw new Error('Rehearsal live event receipt unavailable.')
  return { ...run, progress: change.progress, transactions: [...run.transactions, transaction] }
}

/** Match the live configured-outfit projection, scoped to the rehearsal run.
 * Call in the same owner batch that commits the progress transition. */
export function rehearsalEventGrants(before: PlayerProgress, after: PlayerProgress, grantedAt: number, runId: string): RewardGrant[] {
  if (before.userId !== after.userId) throw new Error('Seasonal reward owner changed.')
  const completed = new Set((before.seasonalProgress ?? []).filter(event => event.completed).map(event => event.id))
  return (after.seasonalProgress ?? []).flatMap(event => {
    if (!event.completed || !event.rewardOutfitId || completed.has(event.id)) return []
    return [createRewardGrant({ userId: after.userId, sourceType: 'live-event', sourceId: `seasonal-quest:${event.id}`, seasonId: FORGE_PASS.id,
      grantedAt, isTest: true, testRunId: runId, items: [{ rewardId: event.rewardOutfitId, kind: 'outfit', quantity: 1 }] })]
  })
}
