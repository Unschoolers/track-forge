import { HTTP_STATUS } from '../http/httpStatus.js'
import { INBOX_RETENTION_MS, announcementId, type InboxEvent } from '../../../../src/domain/progression/inbox.js'
import { CLAIM_GRACE_MS, decodeLiveChallenge, eventEndsAt, type LiveChallenge, type LiveEvent } from '../../../../src/domain/progression/liveChallenge.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { activePlayerIds } from '../auth/playerPresence.js'
import { ANNOUNCEMENT_PARTITION, eligibleSnapshots, snapshotAudience } from '../social/announcementAudience.js'

const partition = ANNOUNCEMENT_PARTITION
export type Announcement = {
  id: string; userId: typeof partition; kind: 'admin-announcement'; createdAt: number; expiresAt: number; ttl: number
  state: 'sending' | 'sent' | 'retracted'; title: string; body: string; sprayCans: number; audience: number; delivered: number
  snapshotId: string; challenge?: LiveChallenge; _etag?: string
}
export { announcementId }
export function announcementCopy(title: unknown, body: unknown, sprayCans: unknown, rawChallenge?: unknown) {
  if (typeof title !== 'string' || typeof body !== 'string' || !title.trim() || !body.trim() || title.trim().length > 100 || body.trim().length > 1000) throw new HttpError(HTTP_STATUS.badRequest, 'Enter a title (100 characters) and message (1000 characters).')
  if (typeof sprayCans !== 'number' || !Number.isInteger(sprayCans) || sprayCans < 0 || sprayCans > 100) throw new HttpError(HTTP_STATUS.badRequest, 'Attach between 0 and 100 spray cans.')
  const challenge = rawChallenge === undefined ? undefined : decodeLiveChallenge(rawChallenge)
  if (rawChallenge !== undefined && !challenge) throw new HttpError(HTTP_STATUS.badRequest, 'Enter a valid live challenge.')
  if (challenge && sprayCans !== 0) throw new HttpError(HTTP_STATUS.badRequest, 'Live challenges cannot include spray cans.')
  return { title: title.trim(), body: body.trim(), sprayCans, ...(challenge ? { challenge } : {}) }
}
const ttl = (expiresAt: number, now: number) => Math.max(1, Math.ceil((expiresAt - now) / 1000))
const store = (config: ApiConfig) => cosmosContainer(config, 'inbox')
function address(config: ApiConfig, id: string) { return store(config).item(id, partition) }
async function get(config: ApiConfig, id: string): Promise<Announcement | undefined> {
  try {
    const row = (await withCosmosRetry(() => address(config, id).read<Announcement>())).resource
    if (row && (row.kind !== 'admin-announcement' || row.userId !== partition || row.id !== id || !row._etag ||
        (row.challenge !== undefined && (!decodeLiveChallenge(row.challenge) || row.sprayCans !== 0)))) throw new Error('Invalid announcement.')
    return row
  } catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}
export function publicAnnouncement(row: Announcement) {
  return { id: row.id, title: row.title, body: row.body, sprayCans: row.sprayCans, createdAt: row.createdAt, state: row.state, audience: row.audience, delivered: row.delivered,
    ...(row.challenge ? { challenge: row.challenge } : {}) }
}
export async function listAnnouncements(config: ApiConfig, now: number) {
  const result = await withCosmosRetry(() => store(config).items.query<Announcement>({
    query: 'SELECT * FROM c WHERE c.kind = "admin-announcement" AND c.expiresAt > @now AND c.state != "retracted" ORDER BY c.createdAt DESC',
    parameters: [{ name: '@now', value: now }],
  }, { partitionKey: partition }).fetchAll())
  return result.resources.map(publicAnnouncement)
}
export async function activeAnnouncements(config: ApiConfig, userId: string, now: number): Promise<Announcement[]> {
  const eligible = await eligibleSnapshots(config, userId, now)
  if (!eligible.size) return []
  const result = await withCosmosRetry(() => store(config).items.query<Announcement>({
    query: 'SELECT * FROM c WHERE c.kind = "admin-announcement" AND c.state = "sent" AND c.expiresAt > @now AND ARRAY_CONTAINS(@snapshots, c.snapshotId)',
    parameters: [{ name: '@now', value: now }, { name: '@snapshots', value: [...eligible] }],
  }, { partitionKey: partition }).fetchAll())
  return result.resources.filter(row => eligible.has(row.snapshotId) && row.createdAt <= now)
}
export function announcementEvent(row: Announcement): Extract<InboxEvent, { kind: 'admin-announcement' }> {
  return { kind: 'admin-announcement', announcementId: row.id, title: row.title, body: row.body, sprayCans: row.sprayCans, claimed: false,
    ...(row.challenge ? { challenge: row.challenge } : {}) }
}

/** Live challenges inherit the announcement's frozen, pseudonymous audience snapshot. */
export async function eligibleChallengeAnnouncements(config: ApiConfig, userId: string, now: number): Promise<LiveEvent[]> {
  const rows = await activeAnnouncements(config, userId, now)
  return rows.flatMap(row => {
    if (!row.challenge) return []
    const event: LiveEvent = { id: row.id, title: row.title, startsAt: row.createdAt, challenge: row.challenge }
    return now <= eventEndsAt(event) + CLAIM_GRACE_MS ? [event] : []
  })
}
export async function liveAnnouncement(config: ApiConfig, id: string, now: number): Promise<Announcement | undefined> {
  const row = await get(config, id)
  return row?.state === 'sent' && row.expiresAt > now ? row : undefined
}

type AnnouncementText = Pick<Announcement, 'title' | 'body'>
type AnnouncementCopy = AnnouncementText & Pick<Announcement, 'sprayCans'> & Pick<Announcement, 'challenge'>

/** Publish one shared record only after the immutable audience snapshot is complete. */
export async function sendAnnouncement(config: ApiConfig, id: string, copy: AnnouncementCopy, now: number) {
  const { title, body, sprayCans } = copy
  let row = await get(config, id)
  if (!row) {
    const recipients = await activePlayerIds(config, now)
    const snapshotId = await snapshotAudience(config, recipients, now)
    const draft: Announcement = { id, userId: partition, kind: 'admin-announcement', createdAt: now,
      expiresAt: now + INBOX_RETENTION_MS, ttl: INBOX_RETENTION_MS / 1000, state: 'sent',
      title, body, sprayCans, snapshotId, audience: recipients.length, delivered: 0, ...(copy.challenge ? { challenge: copy.challenge } : {}) }
    try { await withCosmosRetry(() => store(config).items.create(draft)) }
    catch (error) { if (!isConflictError(error)) throw error }
    row = await get(config, id)
    if (!row) throw new Error('Published announcement unavailable.')
  }
  if (row.state !== 'sent' || row.expiresAt <= now) throw new HttpError(HTTP_STATUS.conflict, 'Announcement unavailable.')
  if (row.title !== title || row.body !== body || row.sprayCans !== sprayCans || JSON.stringify(row.challenge) !== JSON.stringify(copy.challenge)) throw new HttpError(HTTP_STATUS.conflict, 'Announcement ID already belongs to different content.')
  return publicAnnouncement(row)
}
export async function retractAnnouncement(config: ApiConfig, id: string, now: number, committed?: () => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await get(config, id)
    if (!row || row.state === 'retracted') return
    const { _etag, ...old } = row
    try {
      await withCosmosRetry(() => address(config, id).replace({ ...old, state: 'retracted', title: '', body: '', ttl: ttl(row.expiresAt, now) },
        { accessCondition: { type: 'IfMatch', condition: _etag ?? '' } }))
    } catch (error) {
      if (!isPreconditionFailedError(error)) throw error
      continue
    }
    await committed?.()
    return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Announcement changed. Refresh and retry.')
}

type AnnouncementEdit = { copy: AnnouncementText; previous: AnnouncementText }

/** Edit content only. The original audience, attachment, expiry and recipient IDs are immutable. */
export async function editAnnouncement(config: ApiConfig, id: string, edit: AnnouncementEdit, now: number,
  committed?: (revision: string) => Promise<void>) {
  const { title, body } = edit.copy
  const { title: previousTitle, body: previousBody } = edit.previous
  const row = await liveAnnouncement(config, id, now)
  if (!row) throw new HttpError(HTTP_STATUS.conflict, 'Only active, sent announcements can be edited.')
  if (row.title === title && row.body === body) return publicAnnouncement(row)
  if (row.title !== previousTitle || row.body !== previousBody) throw new HttpError(HTTP_STATUS.conflict, 'Announcement text changed. Refresh before editing.')
  const { _etag, ...old } = row
  const next: Announcement = { ...old, title, body, ttl: ttl(row.expiresAt, now) }
  try { await withCosmosRetry(() => address(config, id).replace(next, { accessCondition: { type: 'IfMatch', condition: _etag ?? '' } })) }
  catch (error) {
    if (!isPreconditionFailedError(error)) throw error
    throw new HttpError(HTTP_STATUS.conflict, 'Announcement changed. Refresh before editing.')
  }
  if (_etag) await committed?.(_etag)
  return publicAnnouncement(next)
}
