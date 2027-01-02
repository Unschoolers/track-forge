import { isShopCoinGiftQuantity } from './gifting.js'
import { isShopKey } from './shopCatalog.js'

/** Immutable provenance for a committed reward grant. Ownership remains with the grant authority. */
const SOURCES = ['season-pass', 'cup', 'quest', 'gift', 'driver', 'live-event'] as const
const ITEM_KINDS = ['paint', 'card', 'reaction', 'skin', 'outfit', 'avatar', 'spin-right', 'background', 'xp', 'shop-coins', 'shop-cosmetic'] as const
const INPUT_KEYS = ['userId', 'sourceType', 'sourceId', 'seasonId', 'grantedAt', 'isTest', 'testRunId', 'items']
// Cosmos system metadata is ignored when decoding and never returned.
const GRANT_KEYS = [...INPUT_KEYS, 'id', 'kind', 'schemaVersion', 'ttl', '_rid', '_self', '_etag', '_attachments', '_ts']
const ITEM_KEYS = ['rewardId', 'kind', 'quantity']
const MAX_IDENTIFIER_LENGTH = 256
// Cosmos DB document IDs are limited to 1,023 bytes. Encoded IDs below are ASCII.
const MAX_DOCUMENT_ID_LENGTH = 1023

export type RewardGrantSource = typeof SOURCES[number]
export type RewardGrantItemKind = typeof ITEM_KINDS[number]

export interface RewardGrantItem {
  readonly rewardId: string
  readonly kind: RewardGrantItemKind
  readonly quantity: number
}

export interface RewardGrant {
  readonly id: string
  readonly userId: string
  readonly kind: 'reward-provenance'
  readonly schemaVersion: 1
  readonly sourceType: RewardGrantSource
  readonly sourceId: string
  readonly seasonId?: string
  readonly grantedAt: number
  readonly isTest: boolean
  readonly testRunId?: string
  readonly items: readonly RewardGrantItem[]
  readonly ttl: -1
}

export type RewardGrantInput = Omit<RewardGrant, 'id' | 'kind' | 'schemaVersion' | 'ttl'>

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key))
}

function identifier(value: unknown): value is string {
  // Reject control characters and unpaired surrogates before URI encoding.
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH &&
    value.trim() === value && !/[\p{Cc}\p{Cs}]/u.test(value)
}

function source(value: unknown): value is RewardGrantSource {
  return SOURCES.some(candidate => candidate === value)
}

function itemKind(value: unknown): value is RewardGrantItemKind {
  return ITEM_KINDS.some(candidate => candidate === value)
}

function validShopGrantItem({ kind, rewardId, quantity }: RewardGrantItem): boolean {
  if (kind === 'shop-coins') return rewardId === 'coins' && isShopCoinGiftQuantity(quantity)
  if (kind !== 'shop-cosmetic') return true
  const [car, item, ...rest] = rewardId.split(':')
  return quantity === 1 && rest.length === 0 && isShopKey({ car, item })
}

function decodeItem(value: unknown): RewardGrantItem | undefined {
  if (!object(value) || !hasOnlyKeys(value, ITEM_KEYS) || !identifier(value.rewardId) || !itemKind(value.kind) ||
      typeof value.quantity !== 'number' || !Number.isSafeInteger(value.quantity) || value.quantity <= 0) return
  const item = { rewardId: value.rewardId, kind: value.kind, quantity: value.quantity }
  return validShopGrantItem(item) ? item : undefined
}

function decodeItems(value: unknown): readonly RewardGrantItem[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return
  const items: RewardGrantItem[] = []
  const identities = new Set<string>()
  for (const raw of value) {
    const item = decodeItem(raw)
    if (!item) return
    const identity = JSON.stringify([item.kind, item.rewardId])
    if (identities.has(identity)) return
    identities.add(identity)
    items.push(item)
  }
  return items
}

function validTestScope(isTest: boolean, testRunId: unknown): boolean {
  return isTest ? identifier(testRunId) : testRunId === undefined
}

function decodeInput(value: Record<string, unknown>): RewardGrantInput | undefined {
  const { userId, sourceType, sourceId, seasonId, grantedAt, isTest, testRunId } = value
  if (!identifier(userId) || !source(sourceType) || !identifier(sourceId) ||
      (seasonId !== undefined && !identifier(seasonId)) ||
      typeof grantedAt !== 'number' || !Number.isSafeInteger(grantedAt) || grantedAt < 0 ||
      typeof isTest !== 'boolean' || !validTestScope(isTest, testRunId)) return
  const items = decodeItems(value.items)
  if (!items) return
  return { userId, sourceType, sourceId, grantedAt, isTest, items,
    ...(typeof seasonId === 'string' ? { seasonId } : {}),
    ...(typeof testRunId === 'string' ? { testRunId } : {}) }
}

/** Each encoded segment is separated by a character that encodeURIComponent escapes. */
function grantId(input: RewardGrantInput): string | undefined {
  const scope = input.isTest ? `test:${encodeURIComponent(input.testRunId ?? '')}` : 'production'
  const id = `reward-provenance:${encodeURIComponent(input.userId)}:${input.sourceType}:${encodeURIComponent(input.sourceId)}:${scope}`
  return id.length <= MAX_DOCUMENT_ID_LENGTH ? id : undefined
}

/** Construct a receipt only from valid data. Repeated source grants have the same ID. */
export function createRewardGrant(input: RewardGrantInput): RewardGrant {
  if (!object(input) || !hasOnlyKeys(input, INPUT_KEYS)) throw new TypeError('Invalid reward grant input.')
  const decoded = decodeInput(input)
  const id = decoded && grantId(decoded)
  if (!decoded || !id) throw new TypeError('Invalid reward grant input.')
  return { ...decoded, id, kind: 'reward-provenance', schemaVersion: 1, ttl: -1 }
}

/** Validate stored receipts, including their derived identity and test isolation. */
export function decodeRewardGrant(raw: unknown): RewardGrant | undefined {
  if (!object(raw) || !hasOnlyKeys(raw, GRANT_KEYS) || raw.kind !== 'reward-provenance' ||
      raw.schemaVersion !== 1 || raw.ttl !== -1) return
  const input = decodeInput(raw)
  if (!input) return
  const id = grantId(input)
  if (!id || raw.id !== id) return
  return { ...input, id, kind: 'reward-provenance', schemaVersion: 1, ttl: -1 }
}

/** Account-free render model for a server-authorized support lookup. */
export type RewardGrantDetails = Omit<RewardGrantInput, 'userId'> & { readonly id: string }

export function decodeRewardGrantDetails(value: unknown): RewardGrantDetails | undefined {
  if (!object(value) || typeof value.id !== 'string' || !/^[a-f0-9]{64}$/.test(value.id)) return
  const { id, ...fields } = value
  if (Object.hasOwn(fields, 'userId') || !hasOnlyKeys(fields, INPUT_KEYS)) return
  const input = decodeInput({ ...fields, userId: 'support' })
  if (!input) return
  const { userId: _userId, ...details } = input
  return { id, ...details }
}
