import { relationshipId } from '../../../../src/domain/progression/friends.js'
import { inboxId } from '../../../../src/domain/progression/inboxChallengeOrigin.js'
import { isSeasonId } from '../../../../src/domain/progression/seasonDefinition.js'
import { isWeeklyCupId } from '../../../../src/domain/race/weeklyEvents.js'
import { inboxMessageId } from '../social/inboxMessageId.js'
import { isDigest } from '../tracks/trackBackup.js'
import type { NotificationJob } from './notificationModel.js'

function inboxTargetId(job: NotificationJob, kind: 'track-challenge' | 'friend-request'): string | undefined {
  if (!job.recipientId || !Number.isSafeInteger(job.occurredAt) || job.occurredAt < 0) return undefined
  const id = inboxMessageId(kind, job.externalId, job.occurredAt)
  return inboxId(id) ? id : undefined
}

function cupTargetId(externalId: string, occurrence: 'started' | 'ending'): string | undefined {
  const [, week] = externalId.split(':')
  const value = Number(week)
  return isWeeklyCupId(value) && externalId === `cup:${value}:${occurrence}` ? String(value) : undefined
}

export function notificationTargetId(job: NotificationJob): string | undefined {
  const { externalId } = job
  if (typeof externalId !== 'string') return undefined
  switch (job.type) {
    case 'challenge.received': return isDigest(externalId) ? inboxTargetId(job, 'track-challenge') : undefined
    case 'friend_request.received': return relationshipId(externalId) ? inboxTargetId(job, 'friend-request') : undefined
    case 'cup.started': return cupTargetId(externalId, 'started')
    case 'cup.ending': return cupTargetId(externalId, 'ending')
    case 'season.started': {
      const [, id] = externalId.split(':')
      return isSeasonId(id) && externalId === `season:${id}:started` ? id : undefined
    }
    case 'manual': return undefined
  }
}
