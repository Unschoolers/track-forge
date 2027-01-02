import { inboxId } from './inboxChallengeOrigin.js'
import { isCarId, type CarId } from '../carId.js'
import { isWeeklyCupId } from '../race/cupLeaderboard.js'
import { decodeTrackChallengeEvent, type TrackChallengeEvent } from './trackChallenge.js'
import { decodeFriendRequest, type FriendRequestEvent } from './friends.js'
import { decodeLiveChallenge, type LiveChallenge } from './liveChallenge.js'

export const INBOX_RETENTION_MS = 90 * 86_400_000
export const INBOX_PAGE_SIZE = 20
export const MAX_UNREAD_COUNT = 8

export type InboxEvent =
  | TrackChallengeEvent
  | FriendRequestEvent
  | { readonly kind: 'cup-result'; readonly week: number; readonly car: CarId; readonly rank: number; readonly entrants: number }
  | { readonly kind: 'quest-reward'; readonly receiptId: string; readonly paintCans: number }
  | { readonly kind: 'admin-announcement'; readonly announcementId: string; readonly title: string; readonly body: string; readonly sprayCans: number; readonly claimed: boolean; readonly challenge?: LiveChallenge }

export type InboxAction = { readonly kind: 'view-racer-cards'; readonly week: number; readonly car: CarId }
  | { readonly kind: 'view-garage' }
  | { readonly kind: 'view-friends'; readonly requests?: true }
  | { readonly kind: 'view-quests' }

export interface InboxMessage {
  readonly id: string
  readonly event: InboxEvent
  readonly createdAt: number
  readonly readAt: number | null
}

export interface InboxPage {
  readonly items: readonly InboxMessage[]
  /** Saturates at eight; the UI renders eight as 8+. */
  readonly unread: number
  /** Present on friend-aware unread-only projections; includes read requests still pending. */
  readonly pendingFriendCount?: number
  readonly nextBefore?: string
}

/** A missing count remains unknown when only one source is available. */
export interface InboxBadge {
  readonly unread?: number
  readonly pendingGiftCount?: number
  readonly pendingFriendCount?: number
}

function isInboxObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isUnreadCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_UNREAD_COUNT
}

export function decodeInboxBadge(value: unknown): InboxBadge | null {
  if (!isInboxObject(value)) return null
  const { unread, pendingGiftCount, pendingFriendCount } = value
  const badge = {
    ...(isUnreadCount(unread) ? { unread } : {}),
    ...(isUnreadCount(pendingFriendCount) ? { pendingFriendCount } : {}),
    ...(typeof pendingGiftCount === 'number' && Number.isSafeInteger(pendingGiftCount) && pendingGiftCount >= 0 ? { pendingGiftCount } : {}),
  }
  return badge.unread === undefined && badge.pendingGiftCount === undefined && badge.pendingFriendCount === undefined ? null : badge
}

export function inboxAction(event: InboxEvent): InboxAction | undefined {
  switch (event.kind) {
    case 'cup-result': return { kind: 'view-racer-cards', week: event.week, car: event.car }
    case 'quest-reward': return { kind: 'view-garage' }
    case 'admin-announcement': return event.challenge ? { kind: 'view-quests' } : undefined
    case 'track-challenge': return undefined
    case 'friend-request': return { kind: 'view-friends', requests: true }
  }
}

export { inboxId } from './inboxChallengeOrigin.js'

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 9_999_999_999_999
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function announcementId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
}

function decodeAnnouncement(v: Record<string, unknown>): InboxEvent | null {
  if (!announcementId(v.announcementId) || typeof v.title !== 'string' || !v.title.trim() || v.title.length > 100 ||
      typeof v.body !== 'string' || !v.body.trim() || v.body.length > 1000 || typeof v.sprayCans !== 'number' ||
      !Number.isInteger(v.sprayCans) || v.sprayCans < 0 || v.sprayCans > 100 || typeof v.claimed !== 'boolean') return null
  const challenge = v.challenge === undefined ? undefined : decodeLiveChallenge(v.challenge)
  if (v.challenge !== undefined && (!challenge || v.sprayCans !== 0)) return null
  return { kind: 'admin-announcement', announcementId: v.announcementId, title: v.title, body: v.body, sprayCans: v.sprayCans, claimed: v.claimed,
    ...(challenge ? { challenge } : {}) }
}

export function decodeInboxEvent(value: unknown): InboxEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (v.kind === 'admin-announcement') return decodeAnnouncement(v)
  if (v.kind === 'track-challenge') return decodeTrackChallengeEvent(v)
  if (v.kind === 'friend-request') return decodeFriendRequest(v)
  if (v.kind === 'cup-result' && isWeeklyCupId(v.week) && isCarId(v.car) &&
      positive(v.rank) && positive(v.entrants) && v.rank <= v.entrants) {
    return { kind: v.kind, week: v.week, car: v.car, rank: v.rank, entrants: v.entrants }
  }
  if (v.kind === 'quest-reward' && typeof v.receiptId === 'string' &&
      /^paint:quest:[a-zA-Z0-9:_-]{1,180}$/.test(v.receiptId) && positive(v.paintCans)) {
    return { kind: v.kind, receiptId: v.receiptId, paintCans: v.paintCans }
  }
  return null
}

export function decodeInboxMessage(value: unknown): InboxMessage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const event = decodeInboxEvent(v.event)
  if (!event || !inboxId(v.id) || !timestamp(v.createdAt) || Number(v.id.slice(0, 13)) !== v.createdAt ||
      (v.readAt !== null && (!timestamp(v.readAt) || v.readAt < v.createdAt))) return null
  return { id: v.id, event, createdAt: v.createdAt, readAt: v.readAt }
}

function decodeOrderedMessages(rows: readonly unknown[]): InboxMessage[] | null {
  const items: InboxMessage[] = []
  for (const raw of rows) {
    const item = decodeInboxMessage(raw)
    const previous = items.at(-1)
    if (!item || (previous && previous.id <= item.id)) return null
    items.push(item)
  }
  return items
}

export function decodeInboxPage(value: unknown): InboxPage | null {
  if (!isInboxObject(value)) return null
  const v = value
  if (!Array.isArray(v.items) || v.items.length > INBOX_PAGE_SIZE || !isUnreadCount(v.unread)) return null
  const items = decodeOrderedMessages(v.items)
  if (!items) return null
  if (v.nextBefore !== undefined && (!inboxId(v.nextBefore) || v.nextBefore !== items.at(-1)?.id)) return null
  return { items, unread: v.unread, ...(isUnreadCount(v.pendingFriendCount) ? { pendingFriendCount: v.pendingFriendCount } : {}),
    ...(typeof v.nextBefore === 'string' ? { nextBefore: v.nextBefore } : {}) }
}
