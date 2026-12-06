import { createHash, randomInt } from 'node:crypto'
import { decodeInboxMessage, INBOX_RETENTION_MS, INBOX_PAGE_SIZE, type InboxMessage, type InboxPage, type InboxEvent } from '../../../src/domain/progression/inbox.js'
import { decodePaintTransaction } from '../../../src/domain/progression/paintTransaction.js'
import type { RacerCardAward } from '../../../src/domain/progression/racerCards.js'
import { weeklyCup, PODIUM_SETTLEMENT_GRACE_MS } from '../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { HttpError } from './http.js'
import { readProgress, readPaintTransaction, changeProgressWithReceipt } from './repository.js'
import { activeAnnouncements, liveAnnouncement } from './adminInboxStore.js'
import { addRandomCans, featuredPaintCar, paintTotal } from '../../../src/domain/progression/carPaint.js'
import { periodIds } from '../../../src/domain/progression/quests.js'

type Event = { event: InboxEvent; createdAt: number; sourceId: string }
type StoredMessage = Omit<InboxMessage, 'event'> & { event?: InboxEvent; broadcastId?: string } & { kind: 'inbox-message'; userId: string; schemaVersion: 1; expiresAt: number; ttl: number; _etag?: string }

function ttl(expiresAt: number, now: number): number {
  return Math.max(1, Math.ceil((expiresAt - now) / 1000))
}

export function messageFor(userId: string, event: Event, now: number): StoredMessage | null {
  const expiresAt = event.createdAt + INBOX_RETENTION_MS
  if (event.createdAt > now || expiresAt <= now) return null
  const hash = createHash('sha256').update(JSON.stringify([event.event.kind, event.sourceId])).digest('hex')
  const id = String(event.createdAt).padStart(13, '0') + ':' + hash
  const message = decodeInboxMessage({ id, event: event.event, createdAt: event.createdAt, readAt: null })
  if (!message) throw new Error('Invalid automated inbox event.')
  return { ...message, kind: 'inbox-message', userId, schemaVersion: 1, expiresAt, ttl: ttl(expiresAt, now) }
}

export function questEvent(raw: unknown): Event | null {
  const receipt = decodePaintTransaction(raw)
  if (!receipt || receipt.type !== 'quest-reward') return null
  const amount = Object.values(receipt.delta).reduce((sum, count) => sum + count, 0)
  return { event: { kind: 'quest-reward', receiptId: receipt.id, paintCans: amount }, sourceId: receipt.id, createdAt: receipt.timestamp }
}

export function cupEvent(award: RacerCardAward): Event {
  return { event: { kind: 'cup-result', week: award.week, car: award.car, rank: award.rank, entrants: award.entrants },
    sourceId: String(award.week), createdAt: weeklyCup(award.week).endsAt + PODIUM_SETTLEMENT_GRACE_MS }
}

/** Reconcile from durable committed sources, not best-effort writes after a grant.
 * A partial failure can retry safely; create conflicts never overwrite read state. */
export async function reconcileInbox(config: ApiConfig, userId: string, now: number): Promise<void> {
  const inbox = cosmosContainer(config, 'inbox')
  const options = { partitionKey: userId }
  const since = now - INBOX_RETENTION_MS
  const [progress, receipts, existing] = await Promise.all([
    readProgress(config, userId),
    withCosmosRetry(() => cosmosContainer(config, 'players').items.query<unknown>({
      query: 'SELECT * FROM c WHERE c.kind = "paint-transaction" AND c.type = "quest-reward" AND c.timestamp > @since',
      parameters: [{ name: '@since', value: since }],
    }, options).fetchAll()),
    withCosmosRetry(() => inbox.items.query<string>({
      query: 'SELECT VALUE c.id FROM c WHERE c.expiresAt > @now',
      parameters: [{ name: '@now', value: now }],
    }, options).fetchAll()),
  ])
  const known = new Set(existing.resources)
  const events = (progress?.racerCards ?? []).map(cupEvent)
  for (const raw of receipts.resources) {
    const event = questEvent(raw)
    if (!event) throw new Error('Invalid quest receipt in inbox source.')
    events.push(event)
  }
  for (const event of events) {
    const message = messageFor(userId, event, now)
    if (!message || known.has(message.id)) continue
    try { await withCosmosRetry(() => inbox.items.create(message)) }
    catch (error) { if (!isConflictError(error)) throw error }
  }
}

export async function listInbox(config: ApiConfig, userId: string, now: number, before?: string, announcements = false): Promise<InboxPage> {
  // Only reconcile on the first page, not on every pagination request.
  if (!before) await reconcileInbox(config, userId, now)
  const inbox = cosmosContainer(config, 'inbox')
  const active = announcements ? await activeAnnouncements(config, now) : new Map<string, Extract<InboxEvent, { kind: 'admin-announcement' }>>()
  const filter = ' AND (NOT IS_DEFINED(c.broadcastId) OR ARRAY_CONTAINS(@active, c.broadcastId))'
  const parameters = [{ name: '@now', value: now }, { name: '@active', value: [...active.keys()] }]
  const [page, unread] = await Promise.all([
    withCosmosRetry(() => inbox.items.query<StoredMessage>({
      query: 'SELECT TOP 21 * FROM c WHERE c.expiresAt > @now' + filter + (before ? ' AND c.id < @before' : '') + ' ORDER BY c.id DESC',
      parameters: [...parameters, ...(before ? [{ name: '@before', value: before }] : [])],
    }, { partitionKey: userId, maxItemCount: 21 }).fetchAll()),
    withCosmosRetry(() => inbox.items.query<{ id: string }>({
      query: 'SELECT TOP 8 c.id FROM c WHERE c.expiresAt > @now AND IS_NULL(c.readAt)' + filter,
      parameters,
    }, { partitionKey: userId, maxItemCount: 8 }).fetchAll()),
  ])
  const items = await Promise.all(page.resources.slice(0, INBOX_PAGE_SIZE).map(async row => {
    const event = row.broadcastId ? active.get(row.broadcastId) : row.event
    const claimed = event?.kind === 'admin-announcement' && event.sprayCans > 0 ? await readPaintTransaction(config, userId, 'paint:inbox:' + event.announcementId) : null
    const message = decodeInboxMessage({ ...row, event: event?.kind === 'admin-announcement' ? { ...event, claimed: Boolean(claimed) } : event })
    if (!message || row.userId !== userId || row.schemaVersion !== 1) throw new Error('Invalid inbox message.')
    return message
  }))
  const last = items.at(-1)
  return { items, unread: Math.min(8, unread.resources.length), ...(page.resources.length > INBOX_PAGE_SIZE && last ? { nextBefore: last.id } : {}) }
}

export async function markInboxRead(config: ApiConfig, userId: string, id: string, now: number): Promise<void> {
  const item = cosmosContainer(config, 'inbox').item(id, userId)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { resource: row } = await withCosmosRetry(() => item.read<StoredMessage>())
      if (!row || row.expiresAt <= now) return
      if ((!row.broadcastId && !decodeInboxMessage(row)) || row.userId !== userId || row.id !== id || row.schemaVersion !== 1 || !row._etag) throw new Error('Invalid inbox message.')
      if (row.readAt !== null) return
      // Cosmos TTL is relative to the last modification. Preserve absolute expiry.
      const { _etag, ...document } = row
      await withCosmosRetry(() => item.replace({ ...document, readAt: now, ttl: ttl(row.expiresAt, now) }, {
        accessCondition: { type: 'IfMatch', condition: _etag },
      }))
      return
    } catch (error) {
      if (isNotFoundError(error)) return
      if (!isPreconditionFailedError(error)) throw error
    }
  }
  throw new HttpError(409, 'Inbox changed. Refresh and retry.')
}

/** The receipt and wallet projection commit in the same player partition.
 * Retraction stops new authorizations; claims already authorized may finish. */
export async function claimInboxGift(config: ApiConfig, userId: string, id: string, now: number): Promise<void> {
  const item = cosmosContainer(config, 'inbox').item(id, userId)
  let row: StoredMessage | undefined
  try { row = (await withCosmosRetry(() => item.read<StoredMessage>())).resource }
  catch (error) { if (!isNotFoundError(error)) throw error }
  if (!row || row.userId !== userId || row.id !== id || row.kind !== 'inbox-message' ||
      row.schemaVersion !== 1 || !row.broadcastId || row.expiresAt <= now) throw new HttpError(404, 'Gift unavailable.')
  const sourceId = 'inbox:' + row.broadcastId
  if (await readPaintTransaction(config, userId, 'paint:' + sourceId)) return
  const announcement = await liveAnnouncement(config, row.broadcastId, now)
  if (!announcement || !Number.isInteger(announcement.sprayCans) || announcement.sprayCans < 1 || announcement.sprayCans > 100) throw new HttpError(409, 'Gift no longer available.')
  const count = announcement.sprayCans
  const result = await changeProgressWithReceipt(config, userId, current => {
    if (current.ledger.balance > Number.MAX_SAFE_INTEGER - count) throw new HttpError(409, 'Inventory limit reached.')
    const inventory = addRandomCans(current.ledger.inventory, count, () => randomInt(2 ** 32) / 2 ** 32, featuredPaintCar(periodIds(now).weekly))
    return { ...current, ledger: { ...current.ledger, inventory, balance: paintTotal(inventory) } }
  }, { type: 'inbox-gift', sourceId }, now)
  if (result.transaction?.type !== 'inbox-gift' || result.transaction.sourceId !== sourceId) throw new Error('Gift receipt was not committed.')
}
