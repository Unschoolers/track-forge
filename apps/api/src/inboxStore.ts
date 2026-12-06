import { createHash } from 'node:crypto'
import { decodeInboxMessage, INBOX_RETENTION_MS, INBOX_PAGE_SIZE, type InboxMessage, type InboxPage } from '../../../src/domain/progression/inbox.js'
import { decodePaintTransaction } from '../../../src/domain/progression/paintTransaction.js'
import { racerCardRarity, type RacerCardAward } from '../../../src/domain/progression/racerCards.js'
import { weeklyCup, PODIUM_SETTLEMENT_GRACE_MS } from '../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { HttpError } from './http.js'
import { readProgress } from './repository.js'

export const inboxEnabled = () => process.env.TRACKFORGE_INBOX_ENABLED === 'true'

type Event = Pick<InboxMessage, 'kind' | 'title' | 'body' | 'createdAt'> & { sourceId: string }
type StoredMessage = InboxMessage & { userId: string; schemaVersion: 1; expiresAt: number; ttl: number; _etag?: string }

function ttl(expiresAt: number, now: number): number {
  return Math.max(1, Math.ceil((expiresAt - now) / 1000))
}

export function messageFor(userId: string, event: Event, now: number): StoredMessage | null {
  const expiresAt = event.createdAt + INBOX_RETENTION_MS
  if (event.createdAt > now || expiresAt <= now) return null
  const hash = createHash('sha256').update(JSON.stringify([event.kind, event.sourceId])).digest('hex')
  const id = String(event.createdAt).padStart(13, '0') + ':' + hash
  const message = decodeInboxMessage({ id, kind: event.kind, title: event.title, body: event.body, createdAt: event.createdAt, readAt: null })
  if (!message) throw new Error('Invalid automated inbox event.')
  return { ...message, userId, schemaVersion: 1, expiresAt, ttl: ttl(expiresAt, now) }
}

export function questEvent(raw: unknown): Event | null {
  const receipt = decodePaintTransaction(raw)
  if (!receipt || receipt.type !== 'quest-reward') return null
  const amount = Object.values(receipt.delta).reduce((sum, count) => sum + count, 0)
  return { kind: 'quest-reward', sourceId: receipt.id, createdAt: receipt.timestamp,
    title: 'Quest reward received', body: `${amount} paint can${amount === 1 ? '' : 's'} added to your garage.` }
}

export function cupEvent(award: RacerCardAward): Event {
  return { kind: 'cup-result', sourceId: String(award.week),
    createdAt: weeklyCup(award.week).endsAt + PODIUM_SETTLEMENT_GRACE_MS,
    title: 'Weekly Cup results', body: `You finished #${award.rank} of ${award.entrants} and earned a ${racerCardRarity(award.rank, award.entrants)} racer card.` }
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

export async function listInbox(config: ApiConfig, userId: string, now: number, before?: string): Promise<InboxPage> {
  // Only reconcile on the first page, not on every pagination request.
  if (!before) await reconcileInbox(config, userId, now)
  const inbox = cosmosContainer(config, 'inbox')
  const parameters = [{ name: '@now', value: now }]
  const [page, unread] = await Promise.all([
    withCosmosRetry(() => inbox.items.query<StoredMessage>({
      query: 'SELECT TOP 21 * FROM c WHERE c.expiresAt > @now' + (before ? ' AND c.id < @before' : '') + ' ORDER BY c.id DESC',
      parameters: [...parameters, ...(before ? [{ name: '@before', value: before }] : [])],
    }, { partitionKey: userId, maxItemCount: 21 }).fetchAll()),
    withCosmosRetry(() => inbox.items.query<string>({
      query: 'SELECT TOP 8 VALUE c.id FROM c WHERE c.expiresAt > @now AND IS_NULL(c.readAt)',
      parameters,
    }, { partitionKey: userId, maxItemCount: 8 }).fetchAll()),
  ])
  const items = page.resources.slice(0, INBOX_PAGE_SIZE).map(row => {
    const message = decodeInboxMessage(row)
    if (!message || row.userId !== userId || row.schemaVersion !== 1) throw new Error('Invalid inbox message.')
    return message
  })
  const last = items.at(-1)
  return { items, unread: Math.min(8, unread.resources.length), ...(page.resources.length > INBOX_PAGE_SIZE && last ? { nextBefore: last.id } : {}) }
}

export async function markInboxRead(config: ApiConfig, userId: string, id: string, now: number): Promise<void> {
  const item = cosmosContainer(config, 'inbox').item(id, userId)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { resource: row } = await withCosmosRetry(() => item.read<StoredMessage>())
      if (!row || row.expiresAt <= now) return
      if (!decodeInboxMessage(row) || row.userId !== userId || row.id !== id || row.schemaVersion !== 1 || !row._etag) throw new Error('Invalid inbox message.')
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
