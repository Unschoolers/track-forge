import { HTTP_STATUS } from '../http/httpStatus.js'
import { createHash } from 'node:crypto'
import { HttpError } from '../http/http.js'

export const MAX_TRACK_CHARS = 2_000_000
const MAX_UTF8_BYTES_PER_UTF16_UNIT = 3
export const MAX_TRACK_BYTES = MAX_TRACK_CHARS * MAX_UTF8_BYTES_PER_UTF16_UNIT
export const MAX_EXPORTED_TRACK_ID_CHARS = 256
export const MAX_EXPORTED_TRACK_NAME_CHARS = 128
const MAX_BACKUP_POINTS = 2000
const MAX_BACKUP_TREES = 5000
const MAX_SUPPORTED_BACKUP_FORMAT_VERSION = 6
export const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
export const isDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export interface TrackBackupRevision {
  readonly id: string
  readonly trackId: string
  readonly userId: string
  readonly localTrackId: string
  readonly kind: 'private-track-revision'
  readonly name: string
  readonly revision: string
  readonly formatVersion: number
  readonly bytes: number
  readonly createdAt: number
}
export interface TrackRevisionReader {
  read(trackId: string, revision: string): Promise<TrackBackupRevision | null>
}
export interface StoredTrackRevision {
  readonly metadata: TrackBackupRevision
  readContent(): string
}
export interface TrackBackupStore extends TrackRevisionReader {
  readRevision(trackId: string, revision: string): Promise<StoredTrackRevision | null>
  create(metadata: TrackBackupRevision, content: string): Promise<void>
  list(userId: string, cursor?: string): Promise<TrackBackupPage>
}
export interface TrackBackupPage {
  readonly items: readonly TrackBackupRevision[]
  readonly cursor?: string
}
export interface GhostContentStore {
  createOnly(key: string, content: string): Promise<void>
  read(key: string): Promise<string | null>
}

function supportedBackupVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_SUPPORTED_BACKUP_FORMAT_VERSION
}

function boundedNonBlankText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= maximum
}

function boundedArray(value: unknown, maximum: number): boolean {
  return Array.isArray(value) && value.length <= maximum
}

/** Preserve the exact exported file. Envelope validation is NOT geometry
 * validation or authorship proof. Never publish or rank from this input. */
export function describeBackup(userId: string, content: string, now: number): TrackBackupRevision {
  if (content.length > MAX_TRACK_CHARS) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Track backup is too large.')
  const bytes = Buffer.byteLength(content, 'utf8')
  if (bytes > MAX_TRACK_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Track backup is too large.')
  let envelope: unknown
  try { envelope = JSON.parse(content) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track JSON.') }
  if (!object(envelope) || !['trackforge-track', 'trackforge-track-reply'].includes(String(envelope.format)) ||
      !supportedBackupVersion(envelope.formatVersion)) throw new HttpError(HTTP_STATUS.badRequest, 'Unsupported track export envelope.')
  // Replies preserve the signed original verbatim; use its track metadata for grouping.
  let source: unknown = envelope
  if (envelope.format === 'trackforge-track-reply') {
    if (envelope.formatVersion !== 1 || typeof envelope.original !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Missing original track.')
    try { source = JSON.parse(envelope.original) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid original track.') }
  }
  if (!object(source) || source.format !== 'trackforge-track' || !supportedBackupVersion(source.formatVersion) || !object(source.track)) throw new HttpError(HTTP_STATUS.badRequest, 'Missing track.')
  const track = source.track
  if (!boundedNonBlankText(track.id, MAX_EXPORTED_TRACK_ID_CHARS) || !boundedNonBlankText(track.name, MAX_EXPORTED_TRACK_NAME_CHARS) ||
      !boundedArray(track.points, MAX_BACKUP_POINTS) ||
      (track.trees !== undefined && !boundedArray(track.trees, MAX_BACKUP_TREES))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track backup metadata.')
  const revision = digest(content)
  const trackId = digest(JSON.stringify([userId, track.id]))
  return { id: revision, trackId, userId, localTrackId: track.id, kind: 'private-track-revision',
    name: track.name, revision, formatVersion: envelope.formatVersion, bytes, createdAt: now }
}
function owned(metadata: TrackBackupRevision | null, userId: string, trackId: string, revision: string): TrackBackupRevision {
  if (!metadata || metadata.userId !== userId || metadata.kind !== 'private-track-revision' ||
      metadata.trackId !== trackId || metadata.id !== revision || metadata.revision !== revision) throw new HttpError(HTTP_STATUS.notFound, 'Track revision not found.')
  return metadata
}
export class TrackBackups {
  constructor(private readonly metadata: TrackBackupStore) {}
  async save(userId: string, content: string, now: number): Promise<TrackBackupRevision> {
    const candidate = describeBackup(userId, content, now)
    // One atomic create contains both the metadata and compressed content.
    // A duplicate revision never overwrites the original.
    const previous = await this.metadata.readRevision(candidate.trackId, candidate.revision)
    if (!previous) await this.metadata.create(candidate, content)
    const committed = previous ?? await this.metadata.readRevision(candidate.trackId, candidate.revision)
    const metadata = owned(committed?.metadata ?? null, userId, candidate.trackId, candidate.revision)
    if (!committed || committed.readContent() !== content || metadata.bytes !== candidate.bytes) {
      throw new Error('Track revision content is missing or corrupted.')
    }
    return metadata
  }
  async list(userId: string, cursor?: string): Promise<TrackBackupPage> {
    const page = await this.metadata.list(userId, cursor)
    for (const item of page.items) owned(item, userId, item.trackId, item.revision)
    return page
  }
  async restore(userId: string, trackId: string, revision: string): Promise<string> {
    if (!isDigest(trackId) || !isDigest(revision)) throw new HttpError(HTTP_STATUS.notFound, 'Track revision not found.')
    const stored = await this.metadata.readRevision(trackId, revision)
    const metadata = owned(stored?.metadata ?? null, userId, trackId, revision)
    const content = stored?.readContent() ?? null
    if (content === null || digest(content) !== revision || Buffer.byteLength(content, 'utf8') !== metadata.bytes) {
      throw new Error('Track revision content is missing or corrupted.')
    }
    return content
  }
}
