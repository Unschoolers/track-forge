import type { SocialNotificationPublisher } from '../notifications/notificationEvents.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { ownsReaction, reactionEntitlement } from '../../../../src/domain/progression/reactionLoadout.js'
import { readProgress } from '../progression/repository.js'
import type { ItemDefinition } from '@azure/cosmos'
import { INBOX_RETENTION_MS, inboxId } from '../../../../src/domain/progression/inbox.js'
import { DAILY_TRACK_CHALLENGE_LIMIT, CHALLENGE_SEND_LIMIT_MESSAGE, CHALLENGE_RECEIVE_LIMIT_MESSAGE, decodeTrackChallengeEvent, type TrackChallengeEvent, type RaceReaction } from '../../../../src/domain/progression/trackChallenge.js'
import type { CommunityReportReason } from '../../../../src/domain/community/publicContentPolicy.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { decodeContent, ensureDocumentFits, type CompressedContent } from '../infrastructure/compressedContent.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { registeredPlayerName } from '../auth/playerNames.js'
import { challengeFriend, earnedAvatar, requireAcceptedFriend } from './friendService.js'
import { cosmosPublicContentSafety, creatorSafetyKey } from '../moderation/publicContentSafety.js'
import { digest, isDigest, MAX_TRACK_BYTES } from '../tracks/trackBackup.js'
import { assertWinningChallengeReply, prepareTrackChallenge } from './trackChallengeContent.js'
import { inboxMessageId } from './inboxMessageId.js'

const DAY = 86_400_000
const QUOTA_TTL = 2 * DAY / 1000
type Owned = { id: string; userId: string; kind: string; createdAt: number; ttl: number }
type Quota = { id: string; userId: string; kind: 'track-challenge-quota'; day: number; count: number; ttl: number; _etag?: string }
type Receipt = Owned & { kind: 'track-challenge-sent' }
type ReplyReceipt = Receipt & { originalId: string; contentDigest: string; reaction: RaceReaction | null;
  recipient: string; previousTargetTime: number; originalExpiresAt: number; delivered?: boolean }
type Challenge = Owned & { kind: 'track-challenge'; owner: string; sourceId: string; expiresAt: number;
  event: TrackChallengeEvent; payload: CompressedContent }
type ChallengeProjection = Pick<Challenge, 'id' | 'sourceId' | 'createdAt' | 'expiresAt' | 'event'>
type ChallengePayload = { readonly content: string; readonly reaction?: RaceReaction | undefined }
type ChallengeReply = ChallengePayload & { readonly id: string; readonly operationId?: string }
type ChallengeDelivery = ChallengePayload & {
  readonly previousTargetTime?: number
  readonly replyReceipt?: ReplyReceipt | undefined
  readonly notify: SocialNotificationPublisher
}
type ChallengeSend = { readonly type: 'send'; readonly recipient: unknown; readonly content: string }

const storageId = (id: string) => `challenge:${id}`
const projectedStorageId = (sourceId: string, createdAt: number) => storageId(inboxMessageId('track-challenge', sourceId, createdAt))

async function read<T extends ItemDefinition>(config: ApiConfig, userId: string, id: string): Promise<T | undefined> {
  try { return (await withCosmosRetry(() => cosmosContainer(config, 'inbox').item(id, userId).read<T>())).resource }
  catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
}

function retryable(error: unknown): boolean {
  return isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)
}

function validateQuota(quota: Quota, userId: string, day: number): void {
  if (quota.kind !== 'track-challenge-quota' || quota.userId !== userId ||
      !quota._etag || !Number.isSafeInteger(quota.day) || quota.day > day ||
      !Number.isInteger(quota.count) || quota.count < 0 || quota.count > DAILY_TRACK_CHALLENGE_LIMIT)
    throw new Error('Invalid challenge quota.')
}

/** The quota and idempotent document commit together in one account partition.
 * A failed second (recipient) transaction may consume a sender slot, but never sends twice. */
function nextChallengeQuota(quota: Quota | undefined, userId: string, quotaId: string, day: number, direction: 'send' | 'receive'): ChallengeQuotaWrite {
  if (quota) validateQuota(quota, userId, day)
  const count = quota?.day === day ? quota.count : 0
  if (count >= DAILY_TRACK_CHALLENGE_LIMIT) throw new HttpError(HTTP_STATUS.tooManyRequests, direction === 'send'
    ? CHALLENGE_SEND_LIMIT_MESSAGE : CHALLENGE_RECEIVE_LIMIT_MESSAGE)
  const next: Quota = { id: quotaId, userId: userId, kind: 'track-challenge-quota', day, count: count + 1, ttl: QUOTA_TTL }
  return quota?._etag ? { operationType: 'Replace' as const, id: quotaId, ifMatch: quota._etag, resourceBody: next }
    : { operationType: 'Create' as const, resourceBody: next }
}

async function commitWithQuota<T extends Owned>(config: ApiConfig, document: T, direction: 'send' | 'receive', now: number): Promise<T> {
  const day = Math.floor(now / DAY)
  const quotaId = `challenge-quota:${direction}`
  const container = cosmosContainer(config, 'inbox')
  for (let attempt = 0; attempt < 4; attempt++) {
    const prior = await read<T>(config, document.userId, document.id)
    if (prior) {
      if (prior.id !== document.id || prior.kind !== document.kind || prior.userId !== document.userId)
        throw new Error('Invalid challenge receipt.')
      return prior
    }
    const quota = await read<Quota>(config, document.userId, quotaId)
    const update = nextChallengeQuota(quota, document.userId, quotaId, day, direction)
    if (await commitChallengeBatch(container, document, update)) return document
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Challenge changed. Retry.')
}

type ChallengeQuotaWrite =
  | { operationType: 'Replace'; id: string; ifMatch: string; resourceBody: Quota }
  | { operationType: 'Create'; resourceBody: Quota }

async function commitChallengeBatch<T extends Owned>(container: ReturnType<typeof cosmosContainer>, document: T, update: ChallengeQuotaWrite): Promise<boolean> {
  try {
    const result = await withCosmosRetry(() => container.items.batch([
      { operationType: 'Create' as const, resourceBody: document }, update,
    ], document.userId))
    const statuses = result.result?.map(operation => operation.statusCode) ?? []
    if (statuses.length === 2 && statuses.every(code => code >= 200 && code < 300)) return true
    if (!statuses.some(code => code === 409 || code === 412 || code === 404)) throw new Error('Challenge transaction failed.')
  } catch (error) { if (!retryable(error)) throw error }
  return false
}

async function checkDelivery(config: ApiConfig, sender: string, recipient: string): Promise<void> {
  await Promise.all([requireAccountNotDeleting(config, sender), requireAccountNotDeleting(config, recipient)])
  const safety = cosmosPublicContentSafety(config)
  const senderKey = creatorSafetyKey(sender)
  const [senderBlocks, recipientBlocks, suspended] = await Promise.all([
    safety.blocked(sender), safety.blocked(recipient), safety.suspended(senderKey),
  ])
  if (suspended || senderBlocks.some(entry => entry.key === creatorSafetyKey(recipient)) ||
      recipientBlocks.some(entry => entry.key === senderKey))
    throw new HttpError(HTTP_STATUS.notFound, 'Player unavailable for challenges.')
}

export async function sendTrackChallenge(config: ApiConfig, sender: string, command: ChallengeSend, now: number,
  notify: SocialNotificationPublisher): Promise<void> {
  const recipient = await challengeFriend(config, sender, command.recipient, now)
  await deliverTrackChallenge(config, sender, recipient, { content: command.content, notify }, now)
}

function replySourceId(sender: string, operationId: string): string {
  return digest(JSON.stringify(['track-challenge-reply', sender, operationId]))
}

function checkReplyReceipt(receipt: ReplyReceipt, sender: string, reply: ChallengeReply): void {
  if (!reply.operationId || receipt.userId !== sender || receipt.kind !== 'track-challenge-sent' ||
      receipt.id !== `challenge-sent:${replySourceId(sender, reply.operationId)}` ||
      receipt.originalId !== reply.id || receipt.contentDigest !== digest(reply.content) ||
      receipt.reaction !== (reply.reaction ?? null))
    throw new HttpError(HTTP_STATUS.conflict, 'Challenge operation was already used for another reply.')
  if (typeof receipt.recipient !== 'string' || !receipt.recipient || receipt.recipient === sender ||
      !Number.isFinite(receipt.previousTargetTime) || !Number.isSafeInteger(receipt.createdAt) ||
      !Number.isSafeInteger(receipt.originalExpiresAt) || receipt.originalExpiresAt <= receipt.createdAt ||
      (receipt.delivered !== undefined && receipt.delivered !== true))
    throw new Error('Invalid challenge reply receipt.')
}

export async function replyTrackChallenge(config: ApiConfig, sender: string, reply: ChallengeReply, now: number,
  notify: SocialNotificationPublisher): Promise<void> {
  const { id, content, reaction, operationId } = reply
  if (reaction && !ownsReaction(reaction)) {
    const progress = await readProgress(config, sender)
    if (!ownsReaction(reaction, reactionEntitlement(progress))) throw new HttpError(HTTP_STATUS.forbidden, 'Reaction is locked.')
  }
  const saved = operationId
    ? await read<ReplyReceipt>(config, sender, `challenge-sent:${replySourceId(sender, operationId)}`)
    : undefined
  if (saved) {
    checkReplyReceipt(saved, sender, reply)
    await checkDelivery(config, sender, saved.recipient)
    await requireAcceptedFriend(config, sender, saved.recipient, now)
    if (saved.delivered) return
    if (now >= saved.originalExpiresAt) {
      await acknowledgeExpiredReply(config, saved)
      return
    }
    await deliverTrackChallenge(config, sender, saved.recipient,
      { content, reaction, previousTargetTime: saved.previousTargetTime, replyReceipt: saved, notify }, now)
    return
  }
  const original = await ownedChallenge(config, sender, id, now)
  await checkDelivery(config, sender, original.owner)
  await requireAcceptedFriend(config, sender, original.owner, now)
  const source = decodeContent(original.payload, MAX_TRACK_BYTES)
  if (digest(source) !== original.event.revision) throw new Error('Track challenge content is corrupted.')
  assertWinningChallengeReply(source, content, original.event.targetTime)
  const replyReceipt: ReplyReceipt | undefined = operationId ? {
    id: `challenge-sent:${replySourceId(sender, operationId)}`, userId: sender, kind: 'track-challenge-sent',
    createdAt: now, ttl: Math.ceil((INBOX_RETENTION_MS + 2 * DAY) / 1000),
    originalId: id, contentDigest: digest(content), reaction: reaction ?? null,
    recipient: original.owner, previousTargetTime: original.event.targetTime, originalExpiresAt: original.expiresAt,
  } : undefined
  await deliverTrackChallenge(config, sender, original.owner,
    { content, reaction, previousTargetTime: original.event.targetTime, replyReceipt, notify }, now)
}

async function acknowledgeReply(config: ApiConfig, sender: string, id: string): Promise<void> {
  await withCosmosRetry(() => cosmosContainer(config, 'inbox').item(id, sender).patch([
    { op: 'set', path: '/delivered', value: true },
  ]))
}

async function acknowledgeExpiredReply(config: ApiConfig, receipt: ReplyReceipt): Promise<void> {
  const sourceId = receipt.id.slice('challenge-sent:'.length)
  const record = await read<Challenge>(config, receipt.recipient, projectedStorageId(sourceId, receipt.createdAt))
  if (!record) throw new HttpError(HTTP_STATUS.gone, 'Challenge delivery expired.')
  const event = validatedProjection(record)
  if (record.userId !== receipt.recipient || record.owner !== receipt.userId || record.sourceId !== sourceId ||
      event.revision !== receipt.contentDigest || (event.reaction ?? null) !== receipt.reaction ||
      event.previousTargetTime !== receipt.previousTargetTime)
    throw new Error('Invalid delivered challenge.')
  await acknowledgeReply(config, receipt.userId, receipt.id)
}

function deliveredReply(saved: Partial<ReplyReceipt>, expected: ReplyReceipt): boolean {
  if (saved.originalId !== expected.originalId || saved.contentDigest !== expected.contentDigest ||
      saved.reaction !== expected.reaction || saved.recipient !== expected.recipient ||
      saved.previousTargetTime !== expected.previousTargetTime || saved.originalExpiresAt !== expected.originalExpiresAt)
    throw new HttpError(HTTP_STATUS.conflict, 'Challenge operation was already used for another reply.')
  if (saved.delivered !== undefined && saved.delivered !== true) throw new Error('Invalid challenge reply receipt.')
  return saved.delivered === true
}

async function prepareChallengeDelivery(config: ApiConfig, sender: string, recipient: string | undefined | null,
  payload: ChallengeDelivery, now: number) {
  const { content, reaction, previousTargetTime, replyReceipt } = payload
  const senderName = await registeredPlayerName(config, sender)
  if (!senderName) throw new HttpError(HTTP_STATUS.conflict, 'Choose your registered player name first.')
  if (!recipient || recipient === sender) throw new HttpError(HTTP_STATUS.notFound, 'Player unavailable for challenges.')
  await checkDelivery(config, sender, recipient)
  const prepared = await prepareTrackChallenge(sender, senderName, content)
  const senderAvatar = await earnedAvatar(config, sender)
  // Older clients only decode card portraits in senderAvatar.
  const portraits = senderAvatar ? ('starterId' in senderAvatar ? { senderStarterAvatar: senderAvatar } : { senderAvatar }) : {}
  const event = decodeTrackChallengeEvent({ ...prepared.event, ...portraits,
    ...(reaction === undefined ? {} : { reaction }),
    ...(previousTargetTime === undefined ? {} : { previousTargetTime }) })
  if (!event) throw new Error('Invalid challenge delivery metadata.')
  const sourceId = replyReceipt ? replyReceipt.id.slice('challenge-sent:'.length)
    : digest(JSON.stringify([sender, recipient, prepared.event.revision, Math.floor(now / DAY)]))
  return { recipient, prepared, event, sourceId }
}

async function deliverTrackChallenge(config: ApiConfig, sender: string, recipient: string | undefined | null, payload: ChallengeDelivery,
  now: number): Promise<void> {
  const { replyReceipt, notify } = payload
  const { recipient: validRecipient, prepared, event, sourceId } = await prepareChallengeDelivery(config, sender, recipient, payload, now)
  const candidate: Receipt = replyReceipt ?? { id: `challenge-sent:${sourceId}`, userId: sender,
    kind: 'track-challenge-sent', createdAt: now, ttl: QUOTA_TTL }
  const receipt = await commitWithQuota(config, candidate, 'send', now)
  const createdAt = receipt.createdAt
  if (!Number.isSafeInteger(createdAt) || createdAt > now ||
      (!replyReceipt && Math.floor(createdAt / DAY) !== Math.floor(now / DAY)))
    throw new Error('Invalid challenge send receipt.')
  if (replyReceipt && deliveredReply(receipt, replyReceipt)) return
  const expiresAt = createdAt + INBOX_RETENTION_MS
  const record: Challenge = { id: projectedStorageId(sourceId, createdAt), userId: validRecipient,
    kind: 'track-challenge', owner: sender, sourceId, createdAt, expiresAt,
    ttl: Math.max(1, Math.ceil((expiresAt - now) / 1000)), ...prepared, event }
  ensureDocumentFits(record)
  await checkDelivery(config, sender, validRecipient)
  await requireAcceptedFriend(config, sender, validRecipient, now)
  const delivered = validatedProjection(await commitWithQuota(config, record, 'receive', now))
  await notify({ type: 'challenge.received', id: sourceId, recipientId: validRecipient, occurredAt: createdAt,
    variables: { playerName: delivered.sender, trackName: delivered.trackName } })
  if (replyReceipt) await acknowledgeReply(config, receipt.userId, receipt.id)
}

function validatedProjection(row: ChallengeProjection): TrackChallengeEvent {
  const event = decodeTrackChallengeEvent(row.event)
  if (!event || !isDigest(row.sourceId) || !Number.isSafeInteger(row.createdAt) ||
      row.expiresAt !== row.createdAt + INBOX_RETENTION_MS ||
      row.id !== projectedStorageId(row.sourceId, row.createdAt)) throw new Error('Invalid stored challenge.')
  return event
}

/** Never fetch compressed track bytes on inbox reads. */
export async function listTrackChallengeEvents(config: ApiConfig, recipient: string, now: number) {
  // Include both partial UTC days in the retention window.
  const maximum = DAILY_TRACK_CHALLENGE_LIMIT * (Math.ceil(INBOX_RETENTION_MS / DAY) + 1)
  const rows = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<ChallengeProjection>({
    query: `SELECT TOP ${maximum} c.id,c.sourceId,c.createdAt,c.expiresAt,c.event FROM c WHERE c.kind = "track-challenge" AND c.expiresAt > @now`,
    parameters: [{ name: '@now', value: now }],
  }, { partitionKey: recipient }).fetchAll())
  if (rows.resources.length === 0) return []
  const events = rows.resources.map(row => ({ event: validatedProjection(row), sourceId: row.sourceId, createdAt: row.createdAt }))
  const safety = cosmosPublicContentSafety(config)
  const [blocks, suspended] = await Promise.all([safety.blocked(recipient), safety.suspendedAmong([...new Set(events.map(row => row.event.senderKey))])])
  const blocked = new Set(blocks.map(entry => entry.key))
  return events.filter(row => !blocked.has(row.event.senderKey) && !suspended.has(row.event.senderKey))
}

async function ownedChallenge(config: ApiConfig, recipient: string, id: string, now: number): Promise<Challenge> {
  if (!inboxId(id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid challenge.')
  const row = await read<Challenge>(config, recipient, storageId(id))
  if (row?.kind !== 'track-challenge' || row.userId !== recipient || row.expiresAt <= now)
    throw new HttpError(HTTP_STATUS.notFound, 'Challenge unavailable.')
  const event = validatedProjection(row)
  if (event.senderKey !== creatorSafetyKey(row.owner)) throw new Error('Invalid challenge sender.')
  return row
}

export async function downloadTrackChallenge(config: ApiConfig, recipient: string, id: string, now: number): Promise<string> {
  const row = await ownedChallenge(config, recipient, id, now)
  await checkDelivery(config, row.owner, recipient)
  const content = decodeContent(row.payload, MAX_TRACK_BYTES)
  if (digest(content) !== row.event.revision) throw new Error('Track challenge content is corrupted.')
  return content
}

export async function blockChallengeSender(config: ApiConfig, recipient: string, id: string, now: number): Promise<void> {
  const row = await ownedChallenge(config, recipient, id, now)
  await cosmosPublicContentSafety(config).setBlock(recipient, { key: row.event.senderKey, name: row.event.sender })
}

export async function reportChallengeSender(config: ApiConfig, recipient: string, id: string, reason: CommunityReportReason, now: number): Promise<void> {
  const row = await ownedChallenge(config, recipient, id, now)
  await cosmosPublicContentSafety(config).report(recipient, digest(row.id), row.event.senderKey,
    { kind: 'creator', reason, revision: row.event.revision }, now)
}

