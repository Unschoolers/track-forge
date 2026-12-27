import { createHash } from 'node:crypto'
import { decodeRewardGrant, type RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { isGiftKey, isShopGiftKind, type GiftProtocolVersion } from '../../../../src/domain/progression/gifting.js'
import { validateGiftRecord } from './giftDispatch.js'
import { decodePaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { paintRewardGrant } from './paintGrantProvenance.js'
import { existingGiftRewardGrant } from './existingGrantProvenance.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { readProgress } from './repository.js'
import { reconcileShopWallet } from './shopWalletReconciliation.js'

const PAGE_SIZE = 25
const MAX_TOKEN_LENGTH = 6000
const MAX_CURSOR_LENGTH = 8192
const CURSOR_PATTERN = /^[A-Za-z0-9_-]+$/
const TOKEN_PATTERN = /^[\x20-\x7e]+$/
const PAINT_REWARD_TYPES = ['quest-reward', 'inbox-gift', 'driver-level-reward', 'live-event-reward'] as const

export interface RewardProvenanceFilter {
  readonly userId: string
  readonly seasonId?: string
  readonly includeTest?: boolean
  readonly cursor?: string
  readonly version?: GiftProtocolVersion
}

function scope({ userId, seasonId, includeTest, version = 1 }: RewardProvenanceFilter): string {
  return createHash('sha256').update(JSON.stringify([`reward-provenance-v${version}`, userId, seasonId ?? null, includeTest === true])).digest('hex')
}

function validToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TOKEN_LENGTH && TOKEN_PATTERN.test(value)
}

function invalidCursor(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid reward provenance cursor.')
}

function decodeCursor(filter: RewardProvenanceFilter): string | undefined {
  const cursor = filter.cursor
  if (cursor === undefined) return undefined
  if (!cursor.length || cursor.length > MAX_CURSOR_LENGTH || !CURSOR_PATTERN.test(cursor)) return invalidCursor()
  const bytes = Buffer.from(cursor, 'base64url')
  if (bytes.toString('base64url') !== cursor) return invalidCursor()
  let value: unknown
  try { value = JSON.parse(bytes.toString('utf8')) } catch { return invalidCursor() }
  if (!value || typeof value !== 'object' || !('v' in value) || value.v !== (filter.version ?? 1) ||
      !('scope' in value) || value.scope !== scope(filter) || !('token' in value) || !validToken(value.token))
    return invalidCursor()
  return value.token
}

function encodeCursor(filter: RewardProvenanceFilter, token: string): string {
  if (!validToken(token)) throw new Error('Invalid reward provenance continuation.')
  const cursor = Buffer.from(JSON.stringify({ v: filter.version ?? 1, scope: scope(filter), token })).toString('base64url')
  if (cursor.length > MAX_CURSOR_LENGTH) throw new Error('Reward provenance continuation is too large.')
  return cursor
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeGift(raw: Record<string, unknown>, userId: string): RewardGrant | undefined {
  if (!isGiftKey(raw.key)) throw new Error('Invalid reward gift key.')
  const gift = validateGiftRecord(raw, userId, raw.key)
  if (gift.kind === 'paint-gift' || gift.status !== 'claimed') throw new Error('Invalid reward gift status.')
  return existingGiftRewardGrant(userId, gift)
}

function normalizePaint(raw: Record<string, unknown>, userId: string): RewardGrant | undefined {
  const transaction = decodePaintTransaction(raw)
  if (!transaction || transaction.id !== `paint:${transaction.sourceId}` ||
      !PAINT_REWARD_TYPES.some(type => type === transaction.type) ||
      !Object.values(transaction.delta).every(amount => typeof amount === 'number' && amount > 0))
    throw new Error('Invalid reward paint receipt.')
  return paintRewardGrant(userId, transaction)
}

function giftKind(kind: unknown, version: GiftProtocolVersion = 1): boolean {
  return kind === 'vehicle-gift' || kind === 'outfit-gift' || kind === 'reaction-gift' ||
    (version === 2 && kind === 'shop-gift')
}

function normalize(raw: unknown, filter: RewardProvenanceFilter): RewardGrant {
  if (!record(raw) || raw.userId !== filter.userId) throw new Error('Invalid reward provenance owner.')
  let grant: RewardGrant | undefined
  if (raw.kind === 'reward-provenance') {
    grant = decodeRewardGrant(raw)
    if (grant?.isTest && !filter.includeTest) throw new Error('Unexpected test reward provenance.')
    if (filter.version !== 2 && grant?.items.some(item => isShopGiftKind(item.kind)))
      throw new Error('Unexpected Shop reward provenance.')
  } else if (giftKind(raw.kind, filter.version)) {
    grant = normalizeGift(raw, filter.userId)
  } else if (raw.kind === 'paint-transaction') {
    grant = normalizePaint(raw, filter.userId)
  }
  if (!grant || grant.userId !== filter.userId || (filter.seasonId !== undefined && grant.seasonId !== filter.seasonId))
    throw new Error('Invalid reward provenance receipt.')
  return grant
}

/** One partition-scoped Cosmos page. Storage order is unspecified across receipt kinds. */
export function rewardProvenancePage(rows: readonly unknown[], filter: RewardProvenanceFilter): RewardGrant[] {
  if (rows.length > PAGE_SIZE) throw new Error('Unexpected reward provenance page size.')
  const ids = new Set<string>()
  return rows.map(raw => {
    const grant = normalize(raw, filter)
    if (ids.has(grant.id)) throw new Error('Duplicate reward provenance receipt.')
    ids.add(grant.id)
    return grant
  })
}

function querySpec({ userId, seasonId, includeTest, version }: RewardProvenanceFilter) {
  const paintTypes = PAINT_REWARD_TYPES.map((_, index) => `@paint${index}`)
  // Background receipts are absent from the legacy provenance protocol.
  const backgroundClause = ' AND NOT STARTSWITH(c.sourceId, @backgroundPrefix)'
  const testClause = includeTest ? '' : ' AND c.isTest = false'
  const seasonClause = seasonId === undefined ? '' : ' AND c.seasonId = @season'
  const paintSeasonClause = seasonId === undefined ? '' : ' AND c.type = @live AND STARTSWITH(c.sourceId, @spinPrefix)'
  const shopParameter = version === 2 && seasonId === undefined ? [{ name: '@shopGift', value: 'shop-gift' }] : []
  const shopClause = shopParameter.length === 0 ? '' : ', @shopGift'
  const giftClause = seasonId === undefined
    ? ` OR (c.kind IN (@vehicleGift, @outfitGift, @reactionGift${shopClause}) AND c.status = @claimed)` : ''
  return {
    query: `SELECT * FROM c WHERE c.userId = @user AND ((c.kind = @grant${testClause}${seasonClause}${backgroundClause}) OR (c.kind = @paint AND c.type IN (${paintTypes.join(', ')})${paintSeasonClause})${giftClause})`,
    parameters: [
      { name: '@user', value: userId }, { name: '@grant', value: 'reward-provenance' },
      { name: '@backgroundPrefix', value: 'season-background:' },
      { name: '@paint', value: 'paint-transaction' },
      ...PAINT_REWARD_TYPES.map((value, index) => ({ name: `@paint${index}`, value: String(value) })),
      ...(seasonId === undefined ? [
        { name: '@vehicleGift', value: 'vehicle-gift' }, { name: '@outfitGift', value: 'outfit-gift' },
        { name: '@reactionGift', value: 'reaction-gift' }, ...shopParameter, { name: '@claimed', value: 'claimed' },
      ] : []),
      ...(seasonId === undefined ? [] : [
        { name: '@season', value: seasonId }, { name: '@live', value: 'live-event-reward' },
        { name: '@spinPrefix', value: `event:forge:${seasonId}:` },
      ]),
    ],
  }
}

export async function listRewardProvenance(config: ApiConfig, filter: RewardProvenanceFilter) {
  const token = decodeCursor(filter)
  const page = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<unknown>(querySpec(filter), {
    partitionKey: filter.userId, maxItemCount: PAGE_SIZE, ...(token ? { continuationToken: token } : {}),
  }).fetchNext())
  const items = rewardProvenancePage(page.resources, filter)
  if (page.continuationToken && page.continuationToken === token) throw new Error('Reward provenance continuation did not advance.')
  return {
    items,
    includeTest: filter.includeTest === true,
    ...(page.continuationToken ? { nextCursor: encodeCursor(filter, page.continuationToken) } : {}),
    coverage: { nonPaint: 'recorded-provenance-and-claimed-gifts', paint: 'recorded-reward-transactions',
      historical: 'paint-and-claimed-cosmetic-gifts' },
  }
}

const SHOP_AUDIT_ROW_LIMIT = 250

/** Bounded operator reconciliation, separate from ordinary reward provenance pagination. */
export async function readShopWalletReconciliation(config: ApiConfig, userId: string) {
  if (!isPlayerId(userId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid player ID.')
  const progress = await readProgress(config, userId)
  if (!progress || progress.accountDeletionRequestedAt !== undefined || !progress.shop) return null
  const { resources } = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<unknown>({
    query: `SELECT TOP ${SHOP_AUDIT_ROW_LIMIT + 1} * FROM c WHERE c.userId = @user AND (
      c.kind = @operation OR (c.kind = @paint AND c.type = @shopSale)
      OR (c.kind = @shopGift AND c.rewardKind = @shopCoins AND c.status = @claimed)
      OR (c.kind = @billingReceipt AND (IS_DEFINED(c.coins) OR IS_DEFINED(c.walletRevision))))`,
    parameters: [
      { name: '@user', value: userId }, { name: '@operation', value: 'shop-operation' },
      { name: '@paint', value: 'paint-transaction' }, { name: '@shopSale', value: 'shop-sale' },
      { name: '@shopGift', value: 'shop-gift' }, { name: '@shopCoins', value: 'shop-coins' },
      { name: '@claimed', value: 'claimed' }, { name: '@billingReceipt', value: 'billing-receipt' },
    ],
  }, { partitionKey: userId, maxItemCount: SHOP_AUDIT_ROW_LIMIT + 1 }).fetchAll())
  const latest = await readProgress(config, userId)
  if (!latest || latest.accountDeletionRequestedAt !== undefined) return null
  return reconcileShopWallet({ owner: userId, balance: progress.shop.coins, revision: progress.revision,
    paintSequence: progress.paintSequence ?? 0, rows: resources.slice(0, SHOP_AUDIT_ROW_LIMIT),
    complete: resources.length <= SHOP_AUDIT_ROW_LIMIT && latest._etag === progress._etag })
}
