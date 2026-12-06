import { createHash } from 'node:crypto'
import { INBOX_RETENTION_MS, announcementId, type InboxEvent } from '../../../src/domain/progression/inbox.js'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { HttpError } from './http.js'
import { activePlayerIds } from './playerPresence.js'
import { requireAccountNotDeleting } from './accountDeletionStore.js'

const partition = 'admin-announcements-v1'
const BATCH = 50
const MAX_AUDIENCE = 10000
export type Announcement = {
  id: string; userId: typeof partition; kind: 'admin-announcement'; createdAt: number; expiresAt: number; ttl: number
  state: 'sending' | 'sent' | 'retracted'; title: string; body: string; sprayCans: number; audience: number; delivered: number
  recipients?: string[]; _etag?: string
}
export { announcementId }
export function announcementCopy(title: unknown, body: unknown, sprayCans: unknown) {
  if (typeof title !== 'string' || typeof body !== 'string' || !title.trim() || !body.trim() || title.trim().length > 100 || body.trim().length > 1000) throw new HttpError(400, 'Enter a title (100 characters) and message (1000 characters).')
  if (typeof sprayCans !== 'number' || !Number.isInteger(sprayCans) || sprayCans < 0 || sprayCans > 100) throw new HttpError(400, 'Attach between 0 and 100 spray cans.')
  return { title: title.trim(), body: body.trim(), sprayCans }
}
const ttl = (expiresAt: number, now: number) => Math.max(1, Math.ceil((expiresAt - now) / 1000))
const store = (config: ApiConfig) => cosmosContainer(config, 'inbox')
function address(config: ApiConfig, id: string) { return store(config).item(id, partition) }
async function get(config: ApiConfig, id: string): Promise<Announcement | undefined> {
  try {
    const row = (await withCosmosRetry(() => address(config, id).read<Announcement>())).resource
    if (row && (row.kind !== 'admin-announcement' || row.userId !== partition || row.id !== id || !row._etag)) throw new Error('Invalid announcement.')
    return row
  } catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}
export function publicAnnouncement(row: Announcement) {
  return { id: row.id, title: row.title, body: row.body, sprayCans: row.sprayCans, createdAt: row.createdAt, state: row.state, audience: row.audience, delivered: row.delivered }
}
export async function listAnnouncements(config: ApiConfig, now: number) {
  const result = await withCosmosRetry(() => store(config).items.query<Announcement>({
    query: 'SELECT * FROM c WHERE c.kind = "admin-announcement" AND c.expiresAt > @now AND c.state != "retracted" ORDER BY c.createdAt DESC',
    parameters: [{ name: '@now', value: now }],
  }, { partitionKey: partition }).fetchAll())
  return result.resources.map(publicAnnouncement)
}
export async function activeAnnouncements(config: ApiConfig, now: number): Promise<Map<string, Extract<InboxEvent, { kind: 'admin-announcement' }>>> {
  const result = await withCosmosRetry(() => store(config).items.query<Pick<Announcement, 'id' | 'title' | 'body' | 'sprayCans'>>({
    query: 'SELECT c.id,c.title,c.body,c.sprayCans FROM c WHERE c.kind = "admin-announcement" AND c.state = "sent" AND c.expiresAt > @now',
    parameters: [{ name: '@now', value: now }],
  }, { partitionKey: partition }).fetchAll())
  return new Map(result.resources.map(row => [row.id, { kind: 'admin-announcement', announcementId: row.id, title: row.title, body: row.body, sprayCans: row.sprayCans, claimed: false }] as const))
}
async function createDraft(config: ApiConfig, id: string, title: string, body: string, sprayCans: number, now: number): Promise<Announcement> {
  const recipients = await activePlayerIds(config, now)
  if (recipients.length > MAX_AUDIENCE) throw new HttpError(409, 'Audience exceeds the current broadcast capacity. No announcement was sent.')
  const row: Announcement = { id, userId: partition, kind: 'admin-announcement', createdAt: now, expiresAt: now + INBOX_RETENTION_MS,
    ttl: 86400, state: 'sending', title, body, sprayCans, recipients, audience: recipients.length, delivered: 0 }
  try { await withCosmosRetry(() => store(config).items.create(row)) }
  catch (error) { if (!isConflictError(error)) throw error }
  const saved = await get(config, id)
  if (!saved) throw new Error('Announcement draft unavailable.')
  return saved
}
export async function liveAnnouncement(config: ApiConfig, id: string, now: number): Promise<Announcement | undefined> {
  const row = await get(config, id)
  return row?.state === 'sent' && row.expiresAt > now ? row : undefined
}
export function recipientMessage(row: Announcement, userId: string, now: number) {
  const id = String(row.createdAt).padStart(13, '0') + ':' + createHash('sha256').update(JSON.stringify(['admin-announcement', row.id])).digest('hex')
  return { id, userId, kind: 'inbox-message', schemaVersion: 1, createdAt: row.createdAt, expiresAt: row.expiresAt,
    ttl: ttl(row.expiresAt, now), readAt: null, broadcastId: row.id }
}
async function deliver(config: ApiConfig, row: Announcement, owner: string, now: number): Promise<boolean> {
  try { await requireAccountNotDeleting(config, owner) }
  catch (error) { if (error instanceof HttpError && error.status === 410) return false; throw error }
  try { await withCosmosRetry(() => store(config).items.create(recipientMessage(row, owner, now))) }
  catch (error) { if (!isConflictError(error)) throw error }
  return true
}
/** A frozen audience and conditional checkpoints make retry safe. No recipient sees a partially sent broadcast. */
export async function sendAnnouncement(config: ApiConfig, id: string, title: string, body: string, sprayCans: number, now: number) {
  const row = await get(config, id) ?? await createDraft(config, id, title, body, sprayCans, now)
  if (row.state === 'retracted' || row.expiresAt <= now) throw new HttpError(409, 'Announcement has been retracted or expired.')
  if (row.title !== title || row.body !== body || row.sprayCans !== sprayCans) throw new HttpError(409, 'Announcement ID already belongs to different content.')
  if (row.state === 'sent') return publicAnnouncement(row)
  if (now >= row.createdAt + 86_400_000) throw new HttpError(409, 'Incomplete announcement expired. Start a new one.')
  if (!row.recipients || row.recipients.length > MAX_AUDIENCE) throw new Error('Invalid announcement audience.')
  const batch = row.recipients.slice(0, BATCH)
  let delivered = row.delivered
  for (let i = 0; i < batch.length; i += 5) {
    const outcomes = await Promise.all(batch.slice(i, i + 5).map(owner => deliver(config, row, owner, now)))
    delivered += outcomes.filter(Boolean).length
  }
  const remaining = row.recipients.slice(batch.length)
  const { _etag, recipients: _recipients, ...old } = row
  const next: Announcement = { ...old, delivered, ttl: remaining.length ? Math.max(1, Math.ceil((row.createdAt + 86_400_000 - now) / 1000)) : ttl(row.expiresAt, now), state: remaining.length ? 'sending' : 'sent', ...(remaining.length ? { recipients: remaining } : {}) }
  try { await withCosmosRetry(() => address(config, id).replace(next, { accessCondition: { type: 'IfMatch', condition: _etag ?? '' } })) }
  catch (error) {
    if (!isPreconditionFailedError(error)) throw error
    throw new HttpError(409, 'Announcement changed. Refresh before retrying.')
  }
  return publicAnnouncement(next)
}
export async function retractAnnouncement(config: ApiConfig, id: string, now: number): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await get(config, id)
    if (!row || row.state === 'retracted') return
    const { _etag, recipients: _recipients, ...old } = row
    try {
      await withCosmosRetry(() => address(config, id).replace({ ...old, state: 'retracted', title: '', body: '', ttl: ttl(row.expiresAt, now) },
        { accessCondition: { type: 'IfMatch', condition: _etag ?? '' } }))
      return
    } catch (error) { if (!isPreconditionFailedError(error)) throw error }
  }
  throw new HttpError(409, 'Announcement changed. Refresh and retry.')
}

/** Edit content only. The original audience, attachment, expiry and recipient IDs are immutable. */
export async function editAnnouncement(config: ApiConfig, id: string, title: string, body: string, previousTitle: string, previousBody: string, now: number) {
  const row = await liveAnnouncement(config, id, now)
  if (!row) throw new HttpError(409, 'Only active, sent announcements can be edited.')
  if (row.title === title && row.body === body) return publicAnnouncement(row)
  if (row.title !== previousTitle || row.body !== previousBody) throw new HttpError(409, 'Announcement text changed. Refresh before editing.')
  const { _etag, ...old } = row
  const next: Announcement = { ...old, title, body, ttl: ttl(row.expiresAt, now) }
  try { await withCosmosRetry(() => address(config, id).replace(next, { accessCondition: { type: 'IfMatch', condition: _etag ?? '' } })) }
  catch (error) {
    if (!isPreconditionFailedError(error)) throw error
    throw new HttpError(409, 'Announcement changed. Refresh before editing.')
  }
  return publicAnnouncement(next)
}
