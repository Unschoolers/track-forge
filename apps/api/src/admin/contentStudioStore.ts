import type { SqlQuerySpec } from '@azure/cosmos'
import { decodeStudioLifecycle, nextStudioLifecycle, type StudioLifecycleAction, type StudioLifecycleFilter } from '../../../../src/domain/contentStudio/catalogLifecycle.js'
import { studioSkinId, type StudioSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { hash, stable } from './contentHash.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { decodeStudioContent, decodeStudioThumbnail, decodeStudioRecord, decodeStudioSummary, type StudioContent, type StudioKind, type StudioRecord, type StudioThumbnail } from '../../../../src/domain/contentStudio/catalog.js'

const partition = 'admin-content-studio-v1'
const address = (id: string, revision: string) => `${hash(id)}-${revision}`
const validRevision = (revision: unknown): revision is string => typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision)
const container = () => cosmosContainer(getConfig(), 'inbox')
interface Document { id: string; userId: string; kind: string; record: StudioRecord; _etag?: string; ttl: number; discarded?: boolean; artworkLifecycle?: unknown }
export function isManagedArtwork(record: StudioRecord): boolean {
  return record.content.artwork.type === 'upload' && (record.content.kind === 'avatar' || record.content.kind === 'racer-card')
}
function withArtworkLifecycle(row: Document, record: StudioRecord): StudioRecord {
  const stage = decodeStudioLifecycle(row.artworkLifecycle)
  if (record.lifecycle || (stage && !isManagedArtwork(record))) throw new Error('Invalid stored artwork lifecycle.')
  const lifecycle = stage ?? (row.discarded && isManagedArtwork(record) ? 'archived' : undefined)
  return lifecycle ? { ...record, lifecycle } : record
}
function conflict(): never { throw new HttpError(HTTP_STATUS.conflict, 'Content changed. Reload and try again.') }
function validDiscardedState(discarded: unknown, record: StudioRecord): boolean {
  return discarded === undefined || discarded === false || (discarded === true && record.state === 'draft')
}
function decoded(row: Document, id: string, revision: string): StudioRecord {
  const record = decodeStudioRecord(row.record)
  if (row.userId !== partition || row.kind !== 'admin-content-studio' || row.id !== address(id, revision) ||
      record.content.id !== id || record.revision !== revision || hash(stable(record.content)) !== revision ||
      !row._etag || !validDiscardedState(row.discarded, record)) throw new Error('Invalid content studio record.')
  return record
}
async function readDocument(id: string, revision: string): Promise<Document | undefined> {
  try { return (await withCosmosRetry(() => container().item(address(id, revision), partition).read<Document>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}
function studioKey(id: unknown, revision: unknown) {
  if (typeof id !== 'string' || !id || id.length > 200 || !validRevision(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid content revision.')
  return { id, revision }
}
const activeArtwork = '((NOT IS_DEFINED(c.discarded) OR c.discarded = false) AND NOT IS_DEFINED(c.artworkLifecycle))'
const archivedArtwork = "(c.artworkLifecycle = 'archived' OR (NOT IS_DEFINED(c.artworkLifecycle) AND c.discarded = true AND c.record.content.artwork.type = 'upload' AND c.record.content.kind IN ('avatar', 'racer-card')))"
const trashedArtwork = "c.artworkLifecycle = 'trashed'"
const artworkFilters: Record<StudioLifecycleFilter, string> = {
  active: activeArtwork,
  archived: archivedArtwork,
  trashed: trashedArtwork,
  all: `(${activeArtwork} OR ${archivedArtwork} OR ${trashedArtwork})`,
}
export async function listStudio(cursor?: string, search?: string, kind?: StudioKind, lifecycle: StudioLifecycleFilter = 'active') {
  const query = {
    query: `SELECT c.record.content.id AS id, c.record.content.kind AS kind, c.record.content.label AS label,
      c.record.content.rarity AS rarity, c.record.content.car AS car, c.record.revision AS revision, c.record.state AS state,
      c.record.updatedAt AS updatedAt, c.record.publishedAt AS publishedAt, c.record.thumbnail AS thumbnail,
      c.artworkLifecycle, c.discarded FROM c WHERE c.kind = @kind AND ${artworkFilters[lifecycle]}
      AND (@contentKind = '' OR c.record.content.kind = @contentKind)
      AND (@search = '' OR CONTAINS(LOWER(c.record.content.label), @search) OR CONTAINS(LOWER(c.record.content.id), @search)
        OR CONTAINS(LOWER(c.record.content.kind), @search) OR CONTAINS(REPLACE(LOWER(c.record.content.kind), '-', ' '), @search))
      ORDER BY c.record.updatedAt DESC`,
    parameters: [{ name: '@kind', value: 'admin-content-studio' }, { name: '@search', value: search ?? '' }, { name: '@contentKind', value: kind ?? '' }],
  }
  return studioPage(query, cursor)
}
function studioSummary({ artworkLifecycle, discarded, ...summary }: Record<string, unknown>) {
  const stage = decodeStudioLifecycle(artworkLifecycle) ?? (discarded === true ? 'archived' : undefined)
  return decodeStudioSummary(stage ? { ...summary, lifecycle: stage } : summary)
}

async function studioPage(query: SqlQuerySpec, cursor?: string) {
  const page = await withCosmosRetry(() => container().items.query<Record<string, unknown>>(query, { partitionKey: partition, maxItemCount: 50, continuationTokenLimitInKB: 8, ...(cursor ? { continuationToken: cursor } : {}) }).fetchNext())
  if (page.continuationToken && page.continuationToken === cursor) throw new Error('Content Studio continuation did not advance.')
  return { items: page.resources.map(studioSummary), ...(page.continuationToken ? { nextCursor: page.continuationToken } : {}) }
}

/** No thumbnail, mask or artwork bytes. Newest first so the client can also deduplicate across pages. */
export async function listPublishedLegendarySkins(cursor?: string) {
  const query = {
    query: `SELECT c.record.content.id AS id, c.record.content.kind AS kind, c.record.content.label AS label,
      c.record.content.rarity AS rarity, c.record.content.car AS car, c.record.revision AS revision,
      c.record.state AS state, c.record.updatedAt AS updatedAt, c.record.publishedAt AS publishedAt
      FROM c WHERE c.kind = @kind AND (NOT IS_DEFINED(c.discarded) OR c.discarded = false)
      AND c.record.state = 'published' AND c.record.content.kind = 'vehicle-skin'
      AND c.record.content.rarity = 'Legendary' AND c.record.content.artwork.type = 'upload'
      ORDER BY c.record.publishedAt DESC`,
    parameters: [{ name: '@kind', value: 'admin-content-studio' }],
  }
  const page = await studioPage(query, cursor)
  const latest = new Map<string, { id: StudioSkinId; label: string }>()
  for (const item of page.items) {
    if (item.state !== 'published' || item.kind !== 'vehicle-skin' || item.rarity !== 'Legendary' || latest.has(item.id)) continue
    latest.set(item.id, { id: studioSkinId(item.id, item.revision), label: item.label })
  }
  return { ...page, items: [...latest.values()] }
}

async function loadStudio(id: unknown, revision: unknown) {
  const key = studioKey(id, revision)
  const row = await readDocument(key.id, key.revision)
  if (!row) throw new HttpError(HTTP_STATUS.notFound, 'Content revision not found.')
  return { row, record: decoded(row, key.id, key.revision) }
}
export async function readStudio(id: unknown, revision: unknown): Promise<StudioRecord> {
  const { row, record } = await loadStudio(id, revision)
  return withArtworkLifecycle(row, record)
}
function improvesThumbnail(current: StudioThumbnail | undefined, candidate: StudioThumbnail | undefined): candidate is StudioThumbnail {
  return !!candidate && (!current || Math.max(candidate.width, candidate.height) > Math.max(current.width, current.height))
}
function needsStudioSave(row: Document, record: StudioRecord, thumbnail: StudioThumbnail | undefined): boolean {
  return row.artworkLifecycle === undefined && (row.discarded === true || improvesThumbnail(record.thumbnail, thumbnail))
}
async function existingStudio(row: Document, id: string, revision: string, thumbnail: ReturnType<typeof decodeStudioThumbnail> | undefined): Promise<StudioRecord> {
  const current = decoded(row, id, revision)
  if (!needsStudioSave(row, current, thumbnail)) return withArtworkLifecycle(row, current)
  const record = improvesThumbnail(current.thumbnail, thumbnail) ? { ...current, thumbnail } : current
  const etag = row._etag
  if (!etag) throw new Error('Invalid content studio record.')
  try {
    await withCosmosRetry(() => container().item(row.id, partition).replace({ ...row, record, discarded: false }, { accessCondition: { type: 'IfMatch', condition: etag } }))
    return record
  } catch (error) {
    if (!isPreconditionFailedError(error) && !isConflictError(error)) throw error
    const latest = await readDocument(id, revision)
    if (!latest) return conflict()
    const verified = decoded(latest, id, revision)
    if (!needsStudioSave(latest, verified, thumbnail)) return withArtworkLifecycle(latest, verified)
    return conflict()
  }
}
export async function saveStudio(input: unknown, thumbnailInput?: unknown): Promise<StudioRecord> {
  let content: StudioContent
  let thumbnail: ReturnType<typeof decodeStudioThumbnail> | undefined
  try { content = decodeStudioContent(input); thumbnail = thumbnailInput === undefined ? undefined : decodeStudioThumbnail(thumbnailInput) } catch (error) {
    throw new HttpError(HTTP_STATUS.badRequest, error instanceof Error ? `Invalid content: ${error.message}` : 'Invalid content.')
  }
  const revision = hash(stable(content))
  const existing = await readDocument(content.id, revision)
  if (existing) return existingStudio(existing, content.id, revision, thumbnail)
  const record: StudioRecord = { content, revision, state: 'draft', updatedAt: Date.now(), ...(thumbnail ? { thumbnail } : {}) }
  const document: Document = { id: address(content.id, revision), userId: partition, kind: 'admin-content-studio', record, ttl: -1 }
  try { await withCosmosRetry(() => container().items.create(document)) }
  catch (error) { if (isConflictError(error)) { const row = await readDocument(content.id, revision); if (row) return existingStudio(row, content.id, revision, thumbnail); return conflict() } throw error }
  return record
}
export async function publishStudio(id: unknown, revision: unknown): Promise<StudioRecord> {
  const { row, record: current } = await loadStudio(id, revision)
  if (current.state === 'published') return withArtworkLifecycle(row, current)
  if (row.discarded || withArtworkLifecycle(row, current).lifecycle) throw new HttpError(HTTP_STATUS.conflict, 'Restore this artwork before publishing.')
  const now = Date.now()
  const record: StudioRecord = { ...current, state: 'published', updatedAt: now, publishedAt: now }
  const etag = row._etag
  if (!etag) throw new Error('Invalid content studio record.')
  try { await withCosmosRetry(() => container().item(row.id, partition).replace({ ...row, record }, { accessCondition: { type: 'IfMatch', condition: etag } })) }
  catch (error) {
    if (!isPreconditionFailedError(error) && !isConflictError(error)) throw error
    const latest = await readDocument(current.content.id, current.revision)
    if (latest) {
      const verified = decoded(latest, current.content.id, current.revision)
      if (verified.state === 'published') return withArtworkLifecycle(latest, verified)
    }
    return conflict()
  }
  return record
}

/** Retain immutable artwork for existing racer references; only hide the draft. */
export async function deleteStudio(id: unknown, revision: unknown): Promise<void> {
  const { row, record } = await loadStudio(id, revision)
  if (record.state === 'published') throw new HttpError(HTTP_STATUS.conflict, 'Published content cannot be discarded.')
  if (row.discarded || withArtworkLifecycle(row, record).lifecycle) return
  const etag = row._etag
  if (!etag) throw new Error('Invalid content studio record.')
  try { await withCosmosRetry(() => container().item(row.id, partition).replace({ ...row, discarded: true }, { accessCondition: { type: 'IfMatch', condition: etag } })) }
  catch (error) {
    if (!isPreconditionFailedError(error) && !isConflictError(error)) throw error
    const latest = await readDocument(record.content.id, record.revision)
    if (latest && decoded(latest, record.content.id, record.revision).state === 'draft' && latest.discarded) return
    return conflict()
  }
}

/** Keep lifecycle flags outside immutable revisions so pinned consumers can retain exact artwork. */
export async function setStudioArtworkLifecycle(
  id: unknown, revision: unknown, action: StudioLifecycleAction, assertUnused: (record: StudioRecord) => Promise<void>,
): Promise<StudioRecord> {
  const { row, record } = await loadStudio(id, revision)
  if (!isManagedArtwork(record)) throw new HttpError(HTTP_STATUS.badRequest, 'Only uploaded racer artwork supports this action.')
  const current = withArtworkLifecycle(row, record).lifecycle
  const target = nextStudioLifecycle(action)
  if (current === target) return withArtworkLifecycle(row, record)
  if (current === 'trashed' && action === 'archive') throw new HttpError(HTTP_STATUS.conflict, 'Restore this artwork before archiving.')
  if (action === 'trash') await assertUnused(record)
  const { artworkLifecycle: _previous, discarded: _legacy, ...document } = row
  const next = { ...document, ...(target ? { artworkLifecycle: target } : {}) }
  const etag = row._etag
  if (!etag) throw new Error('Invalid content studio record.')
  try {
    await withCosmosRetry(() => container().item(row.id, partition).replace(next, { accessCondition: { type: 'IfMatch', condition: etag } }))
    return withArtworkLifecycle(next, record)
  } catch (error) {
    if (!isPreconditionFailedError(error) && !isConflictError(error)) throw error
    const latest = await readStudio(record.content.id, record.revision)
    if (latest.lifecycle === target) return latest
    return conflict()
  }
}
