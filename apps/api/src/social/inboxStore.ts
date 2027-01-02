import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomInt } from 'node:crypto'
import { decodeInboxMessage, INBOX_RETENTION_MS, INBOX_PAGE_SIZE, MAX_UNREAD_COUNT, type InboxMessage, type InboxPage, type InboxEvent } from '../../../../src/domain/progression/inbox.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import type { RacerCardAward } from '../../../../src/domain/progression/racerCards.js'
import { weeklyCup, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { readProgress, readPaintTransaction, changeProgressWithReceipt } from '../progression/repository.js'
import { activeAnnouncements, announcementEvent, liveAnnouncement } from '../admin/adminInboxStore.js'
import { addRandomCans, featuredPaintCar, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { listTrackChallengeEvents } from './trackChallengeStore.js'
import { friendRequestEvents } from './friendService.js'
import { inboxMessageId } from './inboxMessageId.js'

type Event = { event: InboxEvent; createdAt: number; sourceId: string }
type StoredMessage = Omit<InboxMessage, 'event'> & { event?: InboxEvent; broadcastId?: string } & { kind: 'inbox-message'; userId: string; schemaVersion: 1; expiresAt: number; ttl: number; _etag?: string }

function ttl(expiresAt: number, now: number): number {
  return Math.max(1, Math.ceil((expiresAt - now) / 1000))
}

export function messageFor(userId: string, event: Event, now: number): StoredMessage | null {
  const expiresAt = event.createdAt + INBOX_RETENTION_MS
  if (event.createdAt > now || expiresAt <= now) return null
  const id = inboxMessageId(event.event.kind, event.sourceId, event.createdAt)
  const message = decodeInboxMessage({ id, event: event.event, createdAt: event.createdAt, readAt: null })
  if (!message) throw new Error('Invalid automated inbox event.')
  return { ...message, kind: 'inbox-message', userId, schemaVersion: 1, expiresAt, ttl: ttl(expiresAt, now) }
}

export function cupEvent(award: RacerCardAward): Event {
  return { event: { kind: 'cup-result', week: award.week, car: award.car, rank: award.rank, entrants: award.entrants },
    sourceId: String(award.week), createdAt: weeklyCup(award.week).endsAt + PODIUM_SETTLEMENT_GRACE_MS }
}

type InboxSources = { announcements?: boolean; challenges?: boolean; friends?: boolean }
type InboxListOptions = InboxSources & { before?: string | undefined; unreadOnly?: boolean }

/** The durable game records and shared announcements are the inbox; reads do not materialize them. */
async function projectMessages(config: ApiConfig, userId: string, now: number, { announcements, challenges, friends }: InboxSources): Promise<StoredMessage[]> {
  const [progress, broadcasts, directChallenges, friendRequests] = await Promise.all([
    readProgress(config, userId),
    announcements ? activeAnnouncements(config, userId, now) : Promise.resolve([]),
    challenges ? listTrackChallengeEvents(config, userId, now) : Promise.resolve([]),
    friends ? friendRequestEvents(config, userId, now) : Promise.resolve([]),
  ])
  const events: Event[] = [...(progress?.racerCards ?? []).map(cupEvent), ...directChallenges, ...friendRequests]
  for (const row of broadcasts) events.push({ event: announcementEvent(row), sourceId: row.id, createdAt: row.createdAt })
  const messages = new Map<string, StoredMessage>()
  for (const event of events) {
    const message = messageFor(userId, event, now)
    if (message) messages.set(message.id, message)
  }
  return [...messages.values()]
}

async function readStates(config: ApiConfig, userId: string, now: number): Promise<Map<string, number>> {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<Pick<StoredMessage, 'id' | 'readAt'>>({
    query: 'SELECT c.id,c.readAt FROM c WHERE c.kind = "inbox-message" AND c.expiresAt > @now AND IS_NUMBER(c.readAt)',
    parameters: [{ name: '@now', value: now }],
  }, { partitionKey: userId }).fetchAll())
  return new Map(result.resources.flatMap(row => typeof row.readAt === 'number' ? [[row.id, row.readAt] as const] : []))
}

function unreadCount(projected: readonly StoredMessage[], states: ReadonlyMap<string, number>): number {
  let count = 0
  for (const row of projected) if (!states.has(row.id) && ++count === MAX_UNREAD_COUNT) return count
  return count
}

/** Current incoming requests are already part of the eligible message projection. */
function countPendingFriends(projected: readonly StoredMessage[]): number {
  let count = 0
  for (const row of projected) if (row.event?.kind === 'friend-request' && ++count === MAX_UNREAD_COUNT) return count
  return count
}

export async function listInbox(config: ApiConfig, userId: string, now: number, options: InboxListOptions = {}): Promise<InboxPage> {
  const { before, unreadOnly } = options
  const [projected, states] = await Promise.all([projectMessages(config, userId, now, options), readStates(config, userId, now)])
  const unread = unreadCount(projected, states)
  // The badge needs neither message content nor per-gift receipt reads.
  if (unreadOnly) return { items: [], unread, ...(options.friends ? { pendingFriendCount: countPendingFriends(projected) } : {}) }
  const sorted = projected.sort((a, b) => a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  const page = sorted.filter(row => !before || row.id < before).slice(0, INBOX_PAGE_SIZE + 1)
  const items = await Promise.all(page.slice(0, INBOX_PAGE_SIZE).map(async row => {
    const event = row.event
    const claimed = event?.kind === 'admin-announcement' && event.sprayCans > 0
      ? await readPaintTransaction(config, userId, `paint:inbox:${event.announcementId}`) : null
    const message = decodeInboxMessage({ ...row, readAt: states.get(row.id) ?? null,
      event: event?.kind === 'admin-announcement' ? { ...event, claimed: Boolean(claimed) } : event })
    if (!message) throw new Error('Invalid inbox message.')
    return message
  }))
  const last = items.at(-1)
  return { items, unread, ...(page.length > INBOX_PAGE_SIZE && last ? { nextBefore: last.id } : {}) }
}

async function readStored(config: ApiConfig, userId: string, id: string): Promise<StoredMessage | undefined> {
  try { return (await withCosmosRetry(() => cosmosContainer(config, 'inbox').item(id, userId).read<StoredMessage>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

/** False requests a new read after an ETag conflict or concurrent deletion. */
async function markStoredMessageRead(inbox: ReturnType<typeof cosmosContainer>, userId: string, id: string, row: StoredMessage, now: number): Promise<boolean> {
  if (row.userId !== userId || row.id !== id || row.kind !== 'inbox-message' || !row._etag) throw new Error('Invalid inbox state.')
  if (row.expiresAt <= now || row.readAt !== null) return true
  const { _etag, ...document } = row
  try {
    await withCosmosRetry(() => inbox.item(id, userId).replace({ ...document, readAt: now, ttl: ttl(row.expiresAt, now) }, {
      accessCondition: { type: 'IfMatch', condition: _etag },
    }))
    return true
  } catch (error) {
    if (!isPreconditionFailedError(error) && !isNotFoundError(error)) throw error
    return false
  }
}

export async function markInboxRead(config: ApiConfig, userId: string, id: string, now: number): Promise<void> {
  const inbox = cosmosContainer(config, 'inbox')
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await readStored(config, userId, id)
    if (row) {
      if (await markStoredMessageRead(inbox, userId, id, row, now)) return
      continue
    }
    const message = (await projectMessages(config, userId, now, { announcements: true, challenges: true, friends: true })).find(candidate => candidate.id === id)
    if (!message) return
    const state = { id, userId, kind: 'inbox-message', schemaVersion: 1, createdAt: message.createdAt,
      expiresAt: message.expiresAt, ttl: ttl(message.expiresAt, now), readAt: now }
    try { await withCosmosRetry(() => inbox.items.create(state)); return }
    catch (error) { if (!isConflictError(error)) throw error }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Inbox changed. Refresh and retry.')
}

/** The receipt and wallet projection commit in the same player partition.
 * Retraction stops new authorizations; claims already authorized may finish. */
export async function claimInboxGift(config: ApiConfig, userId: string, id: string, now: number): Promise<PaintTransaction> {
  // Resolve eligibility from the server-owned snapshot, never from client-submitted content.
  const row = (await projectMessages(config, userId, now, { announcements: true })).find(candidate => candidate.id === id)
  if (row?.event?.kind !== 'admin-announcement') throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
  const sourceId = `inbox:${row.event.announcementId}`
  const receipt = await readPaintTransaction(config, userId, `paint:${sourceId}`)
  if (receipt) {
    if (receipt.type !== 'inbox-gift' || receipt.sourceId !== sourceId) throw new Error('Invalid gift receipt.')
    return receipt
  }
  const announcement = await liveAnnouncement(config, row.event.announcementId, now)
  if (!announcement || !Number.isInteger(announcement.sprayCans) || announcement.sprayCans < 1 || announcement.sprayCans > 100) throw new HttpError(HTTP_STATUS.conflict, 'Gift no longer available.')
  const count = announcement.sprayCans
  const result = await changeProgressWithReceipt(config, userId, current => {
    if (current.ledger.balance > Number.MAX_SAFE_INTEGER - count) throw new HttpError(HTTP_STATUS.conflict, 'Inventory limit reached.')
    const inventory = addRandomCans(current.ledger.inventory, count, () => randomInt(2 ** 32) / 2 ** 32, featuredPaintCar(periodIds(now).weekly))
    return { ...current, ledger: { ...current.ledger, inventory, balance: paintTotal(inventory) } }
  }, { type: 'inbox-gift', sourceId }, now)
  if (result.transaction?.type !== 'inbox-gift' || result.transaction.sourceId !== sourceId) throw new Error('Gift receipt was not committed.')
  return result.transaction
}
