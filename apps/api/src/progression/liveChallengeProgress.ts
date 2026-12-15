import { HTTP_STATUS } from '../http/httpStatus.js'
import { paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { CLAIM_GRACE_MS, eventEndsAt, type LiveEvent, type LiveEventProgress } from '../../../../src/domain/progression/liveChallenge.js'
import type { VerifiedActivity } from './verifiedActivity.js'
import type { PlayerProgress } from './progress.js'
import { HttpError } from '../http/http.js'

function sameEvent(left: LiveEvent, right: LiveEvent): boolean {
  return left.id === right.id && left.startsAt === right.startsAt &&
    left.challenge.objective === right.challenge.objective && left.challenge.car === right.challenge.car &&
    left.challenge.target === right.challenge.target && left.challenge.durationHours === right.challenge.durationHours &&
    left.challenge.rewardColor === right.challenge.rewardColor && left.challenge.rewardCount === right.challenge.rewardCount
}

function stored(current: PlayerProgress, event: LiveEvent): LiveEventProgress | undefined {
  const progress = current.liveEventProgress?.find(item => item.id === event.id)
  if (progress && !sameEvent(progress, event)) throw new Error('Live event definition changed for an existing ID.')
  return progress
}

function objectiveMet(event: LiveEvent, activity: VerifiedActivity): boolean {
  if (activity.event.kind !== 'race') return false
  const required = event.challenge.objective
  if (!activity.event.activities.includes(required)) return false
  return event.challenge.car === null || activity.event.car === event.challenge.car
}

export function liveEventStatus(current: PlayerProgress | null, events: readonly LiveEvent[]): LiveEventProgress[] {
  return events.map(event => {
    const saved = current && stored(current, event)
    return { ...event, count: saved?.count ?? 0, claimed: saved?.claimed ?? false }
  })
}

/** Activity identity is committed atomically by the caller's existing account receipt. */
export function advanceLiveEventProgress(current: PlayerProgress, events: readonly LiveEvent[], activity: VerifiedActivity, now: number): PlayerProgress {
  const before = current.liveEventProgress ?? []
  let progress = before.filter(event => now <= eventEndsAt(event) + CLAIM_GRACE_MS)
  let changed = progress.length !== before.length
  if (activity.event.kind !== 'race') return changed ? { ...current, liveEventProgress: progress } : current
  for (const event of events) {
    const endsAt = eventEndsAt(event)
    if (now < event.startsAt || now >= endsAt || activity.occurredAt < event.startsAt ||
        activity.occurredAt >= endsAt || !objectiveMet(event, activity)) continue
    const previous = stored({ ...current, liveEventProgress: progress }, event)
    if (previous?.claimed || (previous?.count ?? 0) >= event.challenge.target) continue
    if (!previous && progress.length >= 128) throw new HttpError(HTTP_STATUS.conflict, 'Live event history limit reached.')
    const next: LiveEventProgress = { ...event, count: Math.min(event.challenge.target, (previous?.count ?? 0) + 1), claimed: false }
    progress = [...progress.filter(item => item.id !== event.id), next]
    changed = true
  }
  return changed ? { ...current, liveEventProgress: progress } : current
}

export function claimLiveEvent(current: PlayerProgress, event: LiveEvent): PlayerProgress {
  const previous = stored(current, event)
  if (!previous || previous.count < event.challenge.target) throw new HttpError(HTTP_STATUS.conflict, 'Live event challenge is not complete.')
  if (previous.claimed) return current
  const { rewardColor, rewardCount } = event.challenge
  if (current.ledger.balance > Number.MAX_SAFE_INTEGER - rewardCount) throw new HttpError(HTTP_STATUS.conflict, 'Paint inventory limit reached.')
  const inventory = { ...current.ledger.inventory, [rewardColor]: current.ledger.inventory[rewardColor] + rewardCount }
  if (!Number.isSafeInteger(inventory[rewardColor])) throw new HttpError(HTTP_STATUS.conflict, 'Paint inventory limit reached.')
  const liveEventProgress = (current.liveEventProgress ?? []).map(progress =>
    progress.id === event.id ? { ...progress, claimed: true } : progress)
  return { ...current, ledger: { ...current.ledger, inventory, balance: paintTotal(inventory) }, liveEventProgress }
}
