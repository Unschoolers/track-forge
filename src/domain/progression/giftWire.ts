import { isCareerReactionId, type CareerReaction } from './careerReactions.js'
import { isPaintColor, type PaintColor } from './carPaint.js'
import { VEHICLE_SKINS, type VehicleSkinId } from './vehicleSkins.js'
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
  | { readonly rewardKind: 'vehicle-skin'; readonly skinId: VehicleSkinId; readonly releaseWeek: number }
  | { readonly rewardKind: 'racer-card'; readonly rewardId: string; readonly release: number; readonly reward: AvatarReward }
  | { readonly rewardKind: 'avatar'; readonly rewardId: string; readonly release: string; readonly reward: AvatarReward }
  | { readonly rewardKind: 'reaction'; readonly reactionId: CareerReaction }
  | { readonly rewardKind: 'paint-can'; readonly color: PaintColor; readonly quantity: number }
  | { readonly rewardKind: 'random-spray-can'; readonly quantity: number; readonly selection?: Readonly<Partial<Record<PaintColor, number>>> }
)
export interface GiftHistoryPage {
  readonly items: readonly GiftView[]
  readonly nextCursor?: string
}

const KEY = /^[a-f0-9]{32}$/
const EVENT = /^[a-z0-9][a-z0-9-]{0,63}$/
const MAX_MESSAGE_LENGTH = 500
const MAX_QUANTITY = 100
export const GIFT_HISTORY_PAGE_SIZE = 25

export function isGiftHistoryCursor(value: unknown): value is string {
  return typeof value === 'string' && KEY.test(value)
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function quantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_QUANTITY
}
function status(value: unknown): value is GiftStatus {
  return value === 'issued' || value === 'claimed' || value === 'already-owned' || value === 'revoked' || value === 'expired'
}
function base(value: Record<string, unknown>): GiftViewBase | undefined {
  const { key, status: state, issuedAt, expiresAt, claimedAt, revokedAt, message } = value
  if (!isGiftHistoryCursor(key) || !status(state) || !time(issuedAt) || !time(expiresAt) || expiresAt <= issuedAt) return
  if (message !== undefined && (typeof message !== 'string' || !message || message.trim() !== message || message.length > MAX_MESSAGE_LENGTH)) return
  if (state === 'claimed' || state === 'already-owned') {
    if (!time(claimedAt) || claimedAt < issuedAt || claimedAt >= expiresAt || revokedAt !== undefined) return
  } else if (state === 'revoked') {
    if (!time(revokedAt) || revokedAt < issuedAt || revokedAt >= expiresAt || claimedAt !== undefined) return
  } else if (claimedAt !== undefined || revokedAt !== undefined) return
  return { key, status: state, issuedAt, expiresAt,
    ...(typeof claimedAt === 'number' ? { claimedAt } : {}),
    ...(typeof revokedAt === 'number' ? { revokedAt } : {}),
    ...(typeof message === 'string' ? { message } : {}) }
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
      if (typeof value.skinId === 'string' && Object.hasOwn(VEHICLE_SKINS, value.skinId) && isWeeklyCupId(value.releaseWeek))
        return { ...common, rewardKind: 'vehicle-skin', skinId: value.skinId as VehicleSkinId, releaseWeek: value.releaseWeek }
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
export function decodeGiftView(value: unknown): GiftView | undefined {
  if (!object(value)) return
  const common = base(value)
  return common ? decodeReward(value, common) : undefined
}
export function decodeGiftHistoryPage(value: unknown): GiftHistoryPage | undefined {
  if (!object(value) || !Array.isArray(value.items) || value.items.length > GIFT_HISTORY_PAGE_SIZE) return
  if (value.nextCursor !== undefined && !isGiftHistoryCursor(value.nextCursor)) return
  const items: GiftView[] = []
  for (const raw of value.items) {
    const item = decodeGiftView(raw)
    if (!item || items.some(existing => existing.key === item.key)) return
    items.push(item)
  }
  return { items, ...(typeof value.nextCursor === 'string' ? { nextCursor: value.nextCursor } : {}) }
}
