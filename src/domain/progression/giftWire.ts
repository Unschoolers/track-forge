import { isGiftKey, isShopCoinGiftQuantity, isShopGiftKind, MAX_GIFT_MESSAGE_LENGTH, MAX_PAINT_GIFT_QUANTITY, type GiftProtocolVersion, type ShopGiftReward } from './gifting.js'
import { isShopKey } from './shopCatalog.js'
import { isShopAmount } from './shopOffers.js'
import { INBOX_RETENTION_MS } from './inbox.js'
import { isCareerReactionId, type CareerReaction } from './careerReactions.js'
import { isPaintColor, type PaintColor } from './carPaint.js'
import { isGiftableVehicleSkin, type GiftableSkinId } from './vehicleSkins.js'
import { isWeeklyCupId } from '../race/cupLeaderboard.js'
import { decodeAvatarRewards } from './seasonalQuest.js'
import type { AvatarReward } from './seasonalFeature.js'

export type GiftStatus = 'issued' | 'claimed' | 'already-owned' | 'revoked' | 'expired'
type GiftViewBase = {
  readonly key: string
  readonly status: GiftStatus
  readonly issuedAt: number
  readonly expiresAt: number
  readonly claimedAt?: number
  readonly revokedAt?: number
  readonly message?: string
}
export type GiftView = GiftViewBase & (
  | { readonly rewardKind: 'vehicle-skin'; readonly skinId: GiftableSkinId; readonly releaseWeek: number }
  | { readonly rewardKind: 'racer-card'; readonly rewardId: string; readonly release: number; readonly reward: AvatarReward }
  | { readonly rewardKind: 'avatar'; readonly rewardId: string; readonly release: string; readonly reward: AvatarReward }
  | { readonly rewardKind: 'reaction'; readonly reactionId: CareerReaction }
  | { readonly rewardKind: 'paint-can'; readonly color: PaintColor; readonly quantity: number }
  | { readonly rewardKind: 'random-spray-can'; readonly quantity: number; readonly selection?: Readonly<Partial<Record<PaintColor, number>>> }
  | Extract<ShopGiftReward, { rewardKind: 'shop-coins' }>
  | (Extract<ShopGiftReward, { rewardKind: 'shop-cosmetic' }> & { readonly offerRevision: number })
)
type GiftCommandBase = { readonly key: string; readonly message?: string }
export type GiftIssueCommand = GiftCommandBase & (
  | { readonly rewardKind: 'vehicle-skin'; readonly skinId: GiftableSkinId; readonly releaseWeek: number }
  | { readonly rewardKind: 'racer-card'; readonly rewardId: string; readonly release: number }
  | { readonly rewardKind: 'avatar'; readonly rewardId: string; readonly release: string }
  | { readonly rewardKind: 'reaction'; readonly reactionId: CareerReaction }
  | { readonly rewardKind: 'paint-can'; readonly color: PaintColor; readonly quantity: number }
  | { readonly rewardKind: 'random-spray-can'; readonly quantity: number }
  | ShopGiftReward
)
export interface GiftHistoryPage {
  readonly items: readonly GiftView[]
  readonly nextCursor?: string
  /** Present on the first player history page when the server supports badge counts. */
  readonly pendingCount?: number
}

const EVENT = /^[a-z0-9][a-z0-9-]{0,63}$/
// The encoded v1 envelope contains a 64-character scope fingerprint.
const MIN_CURSOR_LENGTH = 120
const MAX_CURSOR_LENGTH = 8192
const CURSOR = /^[A-Za-z0-9_-]+$/
export const GIFT_HISTORY_PAGE_SIZE = 25

export function isGiftHistoryCursor(value: unknown): value is string {
  return typeof value === 'string' && value.length >= MIN_CURSOR_LENGTH && value.length <= MAX_CURSOR_LENGTH && CURSOR.test(value)
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function quantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_PAINT_GIFT_QUANTITY
}
function status(value: unknown): value is GiftStatus {
  return value === 'issued' || value === 'claimed' || value === 'already-owned' || value === 'revoked' || value === 'expired'
}
function validMessage(message: unknown): message is string | undefined {
  return message === undefined || (typeof message === 'string' && !!message &&
    message.trim() === message && message.length <= MAX_GIFT_MESSAGE_LENGTH)
}
function validLifecycle(state: GiftStatus, issuedAt: number, expiresAt: number, claimedAt: unknown, revokedAt: unknown): boolean {
  if (state === 'claimed' || state === 'already-owned')
    return time(claimedAt) && claimedAt >= issuedAt && claimedAt < expiresAt && revokedAt === undefined
  if (state === 'revoked')
    return time(revokedAt) && revokedAt >= issuedAt && revokedAt < expiresAt && claimedAt === undefined
  return claimedAt === undefined && revokedAt === undefined
}
function base(value: Record<string, unknown>): GiftViewBase | undefined {
  const { key, status: state, issuedAt, expiresAt, claimedAt, revokedAt, message } = value
  if (!isGiftKey(key) || !status(state) || !time(issuedAt) || !time(expiresAt) ||
      expiresAt !== issuedAt + INBOX_RETENTION_MS || !validMessage(message) ||
      !validLifecycle(state, issuedAt, expiresAt, claimedAt, revokedAt)) return
  return { key, status: state, issuedAt, expiresAt,
    ...(typeof claimedAt === 'number' ? { claimedAt } : {}),
    ...(typeof revokedAt === 'number' ? { revokedAt } : {}),
    ...(message === undefined ? {} : { message }) }
}
function decodeSelection(value: unknown, total: number): Readonly<Partial<Record<PaintColor, number>>> | undefined {
  if (!object(value)) return
  const selection: Partial<Record<PaintColor, number>> = {}
  let count = 0
  for (const [color, amount] of Object.entries(value)) {
    if (!isPaintColor(color) || !quantity(amount)) return
    selection[color] = amount
    count += amount
  }
  return count === total ? selection : undefined
}
function rewardMetadata(value: Record<string, unknown>): AvatarReward | undefined {
  if (typeof value.rewardId !== 'string') return
  return decodeAvatarRewards([value.reward], [value.rewardId])?.[0]
}
function decodeReward(value: Record<string, unknown>, common: GiftViewBase): GiftView | undefined {
  switch (value.rewardKind) {
    case 'vehicle-skin':
      if (isGiftableVehicleSkin(value.skinId) && isWeeklyCupId(value.releaseWeek))
        return { ...common, rewardKind: 'vehicle-skin', skinId: value.skinId, releaseWeek: value.releaseWeek }
      return
    case 'racer-card':
    case 'avatar':
      return decodeOutfit(value, common)
    case 'reaction':
      return isCareerReactionId(value.reactionId) ? { ...common, rewardKind: 'reaction', reactionId: value.reactionId } : undefined
    case 'paint-can':
      return isPaintColor(value.color) && quantity(value.quantity)
        ? { ...common, rewardKind: 'paint-can', color: value.color, quantity: value.quantity } : undefined
    case 'random-spray-can':
      return decodeRandomPaint(value, common)
    default:
      return
  }
}
function decodeOutfit(value: Record<string, unknown>, common: GiftViewBase): GiftView | undefined {
  const reward = rewardMetadata(value)
  if (!reward || typeof value.rewardId !== 'string') return
  if (value.rewardKind === 'racer-card' && isWeeklyCupId(value.release))
    return { ...common, rewardKind: 'racer-card', rewardId: value.rewardId, release: value.release, reward }
  if (value.rewardKind === 'avatar' && typeof value.release === 'string' && EVENT.test(value.release))
    return { ...common, rewardKind: 'avatar', rewardId: value.rewardId, release: value.release, reward }
}
function decodeRandomPaint(value: Record<string, unknown>, common: GiftViewBase): GiftView | undefined {
  if (!quantity(value.quantity)) return
  if (common.status !== 'claimed') {
    if (value.selection !== undefined) return
    return { ...common, rewardKind: 'random-spray-can', quantity: value.quantity }
  }
  const selection = decodeSelection(value.selection, value.quantity)
  if (selection) return { ...common, rewardKind: 'random-spray-can', quantity: value.quantity, selection }
}
/** Rebuild the wire object from allowlisted fields. Reject malformed responses. */
function decodeShopGift(value: Record<string, unknown>, common: GiftViewBase): GiftView | undefined {
  const { rewardKind, quantity, shopKey, offerRevision } = value
  if (rewardKind === 'shop-coins' && common.status !== 'already-owned' && isShopCoinGiftQuantity(quantity))
    return { ...common, rewardKind, quantity }
  if (rewardKind === 'shop-cosmetic' && isShopKey(shopKey) && isShopAmount(offerRevision))
    return { ...common, rewardKind, shopKey: { car: shopKey.car, item: shopKey.item }, offerRevision }
}

export function decodeGiftView(value: unknown, version: GiftProtocolVersion = 1): GiftView | undefined {
  if (!object(value)) return
  const common = base(value)
  if (!common) return
  if (isShopGiftKind(value.rewardKind)) return version === 2 ? decodeShopGift(value, common) : undefined
  return decodeReward(value, common)
}
export function decodeGiftHistoryPage(value: unknown, version: GiftProtocolVersion = 1): GiftHistoryPage | undefined {
  if (!object(value) || !Array.isArray(value.items) || value.items.length > GIFT_HISTORY_PAGE_SIZE) return
  if (value.nextCursor !== undefined && !isGiftHistoryCursor(value.nextCursor)) return
  if (value.pendingCount !== undefined && !time(value.pendingCount)) return
  const items: GiftView[] = []
  for (const raw of value.items) {
    const item = decodeGiftView(raw, version)
    if (!item || items.some(existing => existing.key === item.key)) return
    items.push(item)
  }
  return { items, ...(typeof value.nextCursor === 'string' ? { nextCursor: value.nextCursor } : {}),
    ...(typeof value.pendingCount === 'number' ? { pendingCount: value.pendingCount } : {}) }
}
