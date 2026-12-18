import { isCareerReactionId, type CareerReaction } from '../../../../src/domain/progression/careerReactions.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { ownsReaction } from '../../../../src/domain/progression/reactionLoadout.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmeticGiftStore } from './cosmeticGiftStore.js'
import { emptyDriverProgress } from './driverProgress.js'
import { isGiftKey, isGiftTimestamp, validGiftWindow, type GiftReceipt } from './giftReceipt.js'

const REQUEST_FIELDS = 2

interface ReactionGiftRequest {
  readonly key: string
  readonly reactionId: CareerReaction
}
interface ReactionGiftRecord extends GiftReceipt {
  readonly kind: 'reaction-gift'
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly reactionId: CareerReaction
}

function giftId(key: string): string {
  if (!isGiftKey(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift identity.')
  return `gift:reaction:${key}`
}

function decode(raw: unknown): ReactionGiftRequest {
  if (!raw || typeof raw !== 'object' || !('key' in raw) || !('reactionId' in raw) ||
      Object.keys(raw).length !== REQUEST_FIELDS || !isGiftKey(raw.key) || !isCareerReactionId(raw.reactionId))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid reaction gift request.')
  return { key: raw.key, reactionId: raw.reactionId }
}

function validate(row: ReactionGiftRecord & { readonly _etag: string }, userId: string, key: string) {
  if (row.id !== giftId(key) || row.key !== key || row.userId !== userId ||
      row.kind !== 'reaction-gift' || row.schemaVersion !== 1 || row.ttl !== -1 ||
      typeof row._etag !== 'string' || !row._etag || !isCareerReactionId(row.reactionId) || !validGiftWindow(row))
    throw new Error('Invalid stored reaction gift.')
  return row
}

// All production career definitions are released for gifting. The milestone
// remains the normal earning requirement and is never changed by a gift.
const store = cosmeticGiftStore<ReactionGiftRequest, ReactionGiftRecord>({
  id: giftId,
  decode,
  validate,
  async authorize(_config, userId, request, now) {
    if (!isGiftTimestamp(now) || !isGiftTimestamp(now + INBOX_RETENTION_MS))
      throw new Error('Invalid gift issuance time.')
    return { id: giftId(request.key), userId, ...request, kind: 'reaction-gift', schemaVersion: 1,
      ttl: -1, issuedAt: now, expiresAt: now + INBOX_RETENTION_MS, status: 'issued' }
  },
  matches: (saved, request) => saved.reactionId === request.reactionId,
  owns: (current, gift) => ownsReaction(gift.reactionId, current.driverProgress),
  grant(current, gift) {
    const progress = current.driverProgress ?? emptyDriverProgress()
    return [{ op: 'set', path: '/driverProgress', value: {
      ...progress, giftedReactionIds: [...(progress.giftedReactionIds ?? []), gift.reactionId],
    } }]
  },
})

export const readReactionGift = store.read
export const issueReactionGift = store.issue
export const claimReactionGift = store.claim
