import { createHash } from 'node:crypto'
import { isGiftKey, type GiftProtocolVersion } from '../../../../src/domain/progression/gifting.js'
import { decodeGiftView, GIFT_HISTORY_PAGE_SIZE, isGiftHistoryCursor, type GiftHistoryPage, type GiftView } from '../../../../src/domain/progression/giftWire.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isLightTrailsGift, validateGiftRecord, type GiftRecord } from './giftDispatch.js'
import { readProgress } from './repository.js'

export { isGiftHistoryCursor } from '../../../../src/domain/progression/giftWire.js'

const MAX_TOKEN_LENGTH = 6000

function project(record: GiftRecord, now: number): unknown {
  const common = {
    key: record.key, issuedAt: record.issuedAt, expiresAt: record.expiresAt,
    status: record.status === 'issued' && now >= record.expiresAt ? 'expired' : record.status,
    ...(record.claimedAt === undefined ? {} : { claimedAt: record.claimedAt }),
    ...(record.revokedAt === undefined ? {} : { revokedAt: record.revokedAt }),
    ...(record.message === undefined ? {} : { message: record.message }),
  }
  switch (record.kind) {
    case 'vehicle-gift':
      return { ...common, rewardKind: 'vehicle-skin', skinId: record.skinId, releaseWeek: record.releaseWeek }
    case 'outfit-gift':
      return { ...common, rewardKind: record.rewardKind, rewardId: record.rewardId, release: record.release,
        reward: { outfitId: record.reward.outfitId, label: record.reward.label, rarity: record.reward.rarity } }
    case 'reaction-gift':
      return { ...common, rewardKind: 'reaction', reactionId: record.reactionId }
    case 'shop-gift':
      return record.rewardKind === 'shop-coins'
        ? { ...common, rewardKind: record.rewardKind, quantity: record.quantity }
        : { ...common, rewardKind: record.rewardKind, shopKey: record.shopKey, offerRevision: record.offerRevision }
    case 'paint-gift':
      if (record.rewardKind === 'paint-can')
        return { ...common, rewardKind: record.rewardKind, color: record.color, quantity: record.quantity }
      return { ...common, rewardKind: record.rewardKind, quantity: record.quantity,
        ...(record.status === 'claimed' ? { selection: record.selection } : {}) }
  }
}

/** Public fields only. A stored random result is disclosed after a successful claim. */
export function publicGift(record: GiftRecord, now: number, version: GiftProtocolVersion = 1): GiftView {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid gift history time.')
  const view = decodeGiftView(project(record, now), version)
  if (!view) throw new Error('Invalid public gift.')
  return view
}

function scope(userId: string, version: GiftProtocolVersion, includeLightTrails: boolean): string {
  const namespace = version === 1 ? 'gift-history' : includeLightTrails ? 'gift-history-v2-light-trails' : 'gift-history-v2'
  return createHash('sha256').update(`${namespace}:${userId}`).digest('hex')
}
function validToken(token: unknown): token is string {
  return typeof token === 'string' && token.length > 0 && token.length <= MAX_TOKEN_LENGTH &&
    /^[\x20-\x7e]+$/.test(token)
}
function encodeCursor(userId: string, token: string, version: GiftProtocolVersion, includeLightTrails: boolean): string {
  if (!validToken(token)) throw new Error('Invalid gift history continuation.')
  const cursor = Buffer.from(JSON.stringify({ v: version, scope: scope(userId, version, includeLightTrails), token })).toString('base64url')
  if (!isGiftHistoryCursor(cursor)) throw new Error('Gift history continuation is too large.')
  return cursor
}
function invalidCursor(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift history cursor.')
}
function decodeCursor(userId: string, cursor: string, version: GiftProtocolVersion, includeLightTrails: boolean): string {
  if (!isGiftHistoryCursor(cursor)) return invalidCursor()
  const bytes = Buffer.from(cursor, 'base64url')
  if (bytes.toString('base64url') !== cursor) return invalidCursor()
  let value: unknown
  try { value = JSON.parse(bytes.toString('utf8')) } catch { return invalidCursor() }
  if (!value || typeof value !== 'object' || !('v' in value) || value.v !== version ||
      !('scope' in value) || value.scope !== scope(userId, version, includeLightTrails) || !('token' in value) || !validToken(value.token))
    return invalidCursor()
  return value.token
}

/** Cosmos preserves the position among equal timestamps in its continuation token. */
export function giftHistoryPage(rows: readonly unknown[], userId: string, now: number, version: GiftProtocolVersion = 1, includeLightTrails = true): GiftHistoryPage {
  if (rows.length > GIFT_HISTORY_PAGE_SIZE) throw new Error('Invalid gift history page.')
  let previous = Number.MAX_SAFE_INTEGER
  const keys = new Set<string>()
  const items = rows.flatMap(raw => {
    if (!raw || typeof raw !== 'object' || !('key' in raw) || !isGiftKey(raw.key))
      throw new Error('Invalid stored gift history key.')
    const record = validateGiftRecord(raw, userId, raw.key)
    if (record.issuedAt > previous || keys.has(record.key)) throw new Error('Invalid gift history order.')
    previous = record.issuedAt
    keys.add(record.key)
    return !includeLightTrails && isLightTrailsGift(record) ? [] : [publicGift(record, now, version)]
  })
  return { items }
}

async function requireHistoryAccess(config: ApiConfig, userId: string): Promise<boolean> {
  await requireAccountNotDeleting(config, userId)
  const progress = await readProgress(config, userId)
  if (progress?.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
  return !!progress
}

function historyKinds(version: GiftProtocolVersion, includeLightTrails: boolean) {
  const legacy = [
    { name: '@vehicle', value: 'vehicle-gift' }, { name: '@outfit', value: 'outfit-gift' },
    { name: '@reaction', value: 'reaction-gift' }, { name: '@paint', value: 'paint-gift' },
  ]
  const parameters = version === 1 ? legacy : [...legacy, { name: '@shop', value: 'shop-gift' }]
  const predicate = `c.kind IN (${parameters.map(parameter => parameter.name).join(', ')})`
  return version === 2 && !includeLightTrails ? {
    predicate: `${predicate} AND (NOT IS_DEFINED(c.shopKey.item) OR c.shopKey.item != @lightTrails)`,
    parameters: [...parameters, { name: '@lightTrails', value: 'lightTrails' }],
  } : { predicate, parameters }
}

/** Aggregate only live issued gifts in the authenticated owner's partition. */
async function pendingGiftCount(config: ApiConfig, userId: string, now: number, version: GiftProtocolVersion, includeLightTrails: boolean): Promise<number> {
  const kinds = historyKinds(version, includeLightTrails)
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<number>({
    query: `SELECT VALUE COUNT(1) FROM c WHERE ${kinds.predicate} AND c.status = @issued AND c.expiresAt > @now`,
    parameters: [
      ...kinds.parameters,
      { name: '@issued', value: 'issued' }, { name: '@now', value: now },
    ],
  }, { partitionKey: userId }).fetchAll())
  const count = result.resources[0]
  if (result.resources.length !== 1 || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
    throw new Error('Invalid pending gift count.')
  return count
}

export async function listPendingGiftCount(
  config: ApiConfig, userId: string, now: number, options: { version: GiftProtocolVersion; includeLightTrails: boolean },
): Promise<number> {
  if (!await requireHistoryAccess(config, userId)) return 0
  const count = await pendingGiftCount(config, userId, now, options.version, options.includeLightTrails)
  return await requireHistoryAccess(config, userId) ? count : 0
}

interface GiftHistoryOptions {
  readonly version: GiftProtocolVersion
  readonly includePendingCount?: boolean
  readonly includeLightTrails?: boolean
}

export async function listGiftHistory(
  config: ApiConfig, userId: string, now: number, cursor?: string, options: boolean | GiftHistoryOptions = false,
): Promise<GiftHistoryPage> {
  const { version, includePendingCount, includeLightTrails = true } = typeof options === 'boolean'
    ? { version: 1 as const, includePendingCount: options } : options
  const token = cursor === undefined ? undefined : decodeCursor(userId, cursor, version, includeLightTrails)
  if (!await requireHistoryAccess(config, userId)) return { items: [], ...(includePendingCount && !cursor ? { pendingCount: 0 } : {}) }
  const kinds = historyKinds(version, includeLightTrails)
  const page = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<unknown>({
    query: `SELECT * FROM c WHERE ${kinds.predicate} ORDER BY c.issuedAt DESC`,
    parameters: kinds.parameters,
  }, { partitionKey: userId, maxItemCount: GIFT_HISTORY_PAGE_SIZE, ...(token ? { continuationToken: token } : {}) }).fetchNext())
  const pageResult = giftHistoryPage(page.resources, userId, now, version, includeLightTrails)
  const pendingCount = includePendingCount && !cursor ? await pendingGiftCount(config, userId, now, version, includeLightTrails) : undefined
  if (!await requireHistoryAccess(config, userId)) return { items: [], ...(pendingCount !== undefined ? { pendingCount: 0 } : {}) }
  const result = { ...pageResult, ...(pendingCount !== undefined ? { pendingCount } : {}) }
  if (!page.continuationToken) return result
  if (page.continuationToken === token) throw new Error('Gift history continuation did not advance.')
  return { ...result, nextCursor: encodeCursor(userId, page.continuationToken, version, includeLightTrails) }
}
