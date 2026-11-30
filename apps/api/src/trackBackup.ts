import { createHash } from 'node:crypto'
import { HttpError } from './http.js'

export const MAX_TRACK_CHARS = 2_000_000
export const MAX_TRACK_BYTES = MAX_TRACK_CHARS * 3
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
export interface TrackBackupStore {
  read(trackId: string, revision: string): Promise<TrackBackupRevision | null>
  create(metadata: TrackBackupRevision): Promise<void>
  list(userId: string, cursor?: string): Promise<TrackBackupPage>
}
export interface TrackBackupPage {
  readonly items: readonly TrackBackupRevision[]
  readonly cursor?: string
}
export interface TrackBlobStore {
  createOnly(key: string, content: string): Promise<void>
  read(key: string): Promise<string | null>
}

/** Preserve the exact exported file. Envelope validation is NOT geometry
 * validation or authorship proof. Never publish or rank from this input. */
export function describeBackup(userId: string, content: string, now: number): TrackBackupRevision {
  if (content.length > MAX_TRACK_CHARS || Buffer.byteLength(content, 'utf8') > MAX_TRACK_BYTES) throw new HttpError(413, 'Track backup is too large.')
  let envelope: unknown
  try { envelope = JSON.parse(content) } catch { throw new HttpError(400, 'Invalid track JSON.') }
  if (!object(envelope) || !['trackforge-track', 'trackforge-track-reply'].includes(String(envelope.format)) ||
      typeof envelope.formatVersion !== 'number' || !Number.isSafeInteger(envelope.formatVersion) ||
      envelope.formatVersion < 1 || envelope.formatVersion > 6) throw new HttpError(400, 'Unsupported track export envelope.')
  // Replies preserve the signed original verbatim; use its track metadata for grouping.
  let source: unknown = envelope
  if (envelope.format === 'trackforge-track-reply') {
    if (envelope.formatVersion !== 1 || typeof envelope.original !== 'string') throw new HttpError(400, 'Missing original track.')
    try { source = JSON.parse(envelope.original) } catch { throw new HttpError(400, 'Invalid original track.') }
  }
  if (!object(source) || source.format !== 'trackforge-track' || typeof source.formatVersion !== 'number' || !Number.isSafeInteger(source.formatVersion) || source.formatVersion < 1 || source.formatVersion > 6 || !object(source.track)) throw new HttpError(400, 'Missing track.')
  const track = source.track
  if (typeof track.id !== 'string' || !track.id.trim() || track.id.length > 256 ||
      typeof track.name !== 'string' || !track.name.trim() || track.name.length > 128 ||
      !Array.isArray(track.points) || track.points.length > 2000 ||
      (track.trees !== undefined && (!Array.isArray(track.trees) || track.trees.length > 5000))) throw new HttpError(400, 'Invalid track backup metadata.')
  const revision = digest(content)
  const trackId = digest(JSON.stringify([userId, track.id]))
  return { id: revision, trackId, userId, localTrackId: track.id, kind: 'private-track-revision',
    name: track.name, revision, formatVersion: envelope.formatVersion, bytes: Buffer.byteLength(content, 'utf8'), createdAt: now }
}
function blobKey(trackId: string, revision: string): string { return trackId + '/' + revision + '.json' }
function owned(metadata: TrackBackupRevision | null, userId: string, trackId: string, revision: string): TrackBackupRevision {
  if (!metadata || metadata.userId !== userId || metadata.kind !== 'private-track-revision' ||
      metadata.trackId !== trackId || metadata.id !== revision || metadata.revision !== revision) throw new HttpError(404, 'Track revision not found.')
  return metadata
}
export class TrackBackups {
  constructor(private readonly metadata: TrackBackupStore, private readonly blobs: TrackBlobStore) {}
  async save(userId: string, content: string, now: number): Promise<TrackBackupRevision> {
    const candidate = describeBackup(userId, content, now)
    const previous = await this.metadata.read(candidate.trackId, candidate.revision)
    if (previous) {
      const committed = owned(previous, userId, candidate.trackId, candidate.revision)
      // A retry also repairs a missing blob without altering an existing revision.
      await this.blobs.createOnly(blobKey(candidate.trackId, candidate.revision), content)
      return committed
    }
    // Blob before metadata. The deterministic key allows an interrupted write to
    // be retried safely. Orphan blobs require a future garbage collection policy.
    await this.blobs.createOnly(blobKey(candidate.trackId, candidate.revision), content)
    await this.metadata.create(candidate)
    const committed = owned(await this.metadata.read(candidate.trackId, candidate.revision), userId, candidate.trackId, candidate.revision)
    return committed
  }
  async list(userId: string, cursor?: string): Promise<TrackBackupPage> {
    const page = await this.metadata.list(userId, cursor)
    for (const item of page.items) owned(item, userId, item.trackId, item.revision)
    return page
  }
  async restore(userId: string, trackId: string, revision: string): Promise<string> {
    if (!isDigest(trackId) || !isDigest(revision)) throw new HttpError(404, 'Track revision not found.')
    const metadata = owned(await this.metadata.read(trackId, revision), userId, trackId, revision)
    const content = await this.blobs.read(blobKey(trackId, revision))
    if (content === null || digest(content) !== revision || Buffer.byteLength(content, 'utf8') !== metadata.bytes) {
      throw new Error('Track revision content is missing or corrupted.')
    }
    return content
  }
}
