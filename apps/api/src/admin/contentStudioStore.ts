import type { SqlQuerySpec } from '@azure/cosmos'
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
interface Document { id: string; userId: string; kind: string; record: StudioRecord; _etag?: string; ttl: number; discarded?: boolean }
function conflict(): never { throw new HttpError(HTTP_STATUS.conflict, 'Content changed. Reload and try again.') }
function decoded(row: Document, id: string, revision: string): StudioRecord {
  const record = decodeStudioRecord(row.record)
  if (!record || row.userId !== partition || row.kind !== 'admin-content-studio' || row.id !== address(id, revision) || record.content.id !== id || record.revision !== revision || hash(stable(record.content)) !== revision || !row._etag || (row.discarded !== undefined && typeof row.discarded !== 'boolean') || (row.discarded && record.state === 'published')) throw new Error('Invalid content studio record.')
  return record
}
async function readDocument(id: string, revision: string): Promise<Document | undefined> {
  try { return (await withCosmosRetry(() => container().item(address(id, revision), partition).read<Document>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}
function checkKey(id: unknown, revision: unknown): asserts id is string {
  if (typeof id !== 'string' || !id || id.length > 200 || !validRevision(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid content revision.')
}
export async function listStudio(cursor?: string, search?: string, kind?: StudioKind) {
  const query = { query: `SELECT c.record.content.id AS id, c.record.content.kind AS kind, c.record.content.label AS label, c.record.content.rarity AS rarity, c.record.content.car AS car, c.record.revision AS revision, c.record.state AS state, c.record.updatedAt AS updatedAt, c.record.publishedAt AS publishedAt, c.record.thumbnail AS thumbnail FROM c WHERE c.kind = @kind AND (NOT IS_DEFINED(c.discarded) OR c.discarded = false) AND (@contentKind = '' OR c.record.content.kind = @contentKind) AND (@search = '' OR CONTAINS(LOWER(c.record.content.label), @search) OR CONTAINS(LOWER(c.record.content.id), @search) OR CONTAINS(LOWER(c.record.content.kind), @search) OR CONTAINS(REPLACE(LOWER(c.record.content.kind), '-', ' '), @search)) ORDER BY c.record.updatedAt DESC`, parameters: [{ name: '@kind', value: 'admin-content-studio' }, { name: '@search', value: search ?? '' }, { name: '@contentKind', value: kind ?? '' }] }
  return studioPage(query, cursor)
}

async function studioPage(query: SqlQuerySpec, cursor?: string) {
  const page = await withCosmosRetry(() => container().items.query(query, { partitionKey: partition, maxItemCount: 50, continuationTokenLimitInKB: 8, ...(cursor ? { continuationToken: cursor } : {}) }).fetchNext())
  if (page.continuationToken && page.continuationToken === cursor) throw new Error('Content Studio continuation did not advance.')
  return { items: page.resources.map(decodeStudioSummary), ...(page.continuationToken ? { nextCursor: page.continuationToken } : {}) }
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

export async function readStudio(id: unknown, revision: unknown): Promise<StudioRecord> {
  checkKey(id, revision)
  const row = await readDocument(id, revision as string)
  if (!row) throw new HttpError(HTTP_STATUS.notFound, 'Content revision not found.')
  return decoded(row, id, revision as string)
}
function improvesThumbnail(current: StudioThumbnail | undefined, candidate: StudioThumbnail | undefined): candidate is StudioThumbnail {
  return !!candidate && (!current || Math.max(candidate.width, candidate.height) > Math.max(current.width, current.height))
}
async function existingStudio(row: Document, id: string, revision: string, thumbnail: ReturnType<typeof decodeStudioThumbnail> | undefined): Promise<StudioRecord> {
  const current = decoded(row, id, revision)
  if (!improvesThumbnail(current.thumbnail, thumbnail) && !row.discarded) return current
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
    if (!latest.discarded && !improvesThumbnail(verified.thumbnail, thumbnail)) return verified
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
  const record: StudioRecord = { content: content as StudioContent, revision, state: 'draft', updatedAt: Date.now(), ...(thumbnail ? { thumbnail } : {}) }
  const document: Document = { id: address(content.id, revision), userId: partition, kind: 'admin-content-studio', record, ttl: -1 }
  try { await withCosmosRetry(() => container().items.create(document)) }
  catch (error) { if (isConflictError(error)) { const row = await readDocument(content.id, revision); if (row) return existingStudio(row, content.id, revision, thumbnail); return conflict() } throw error }
  return record
}
export async function publishStudio(id: unknown, revision: unknown): Promise<StudioRecord> {
  checkKey(id, revision)
  const row = await readDocument(id, revision as string)
  if (!row) throw new HttpError(HTTP_STATUS.notFound, 'Content revision not found.')
  const current = decoded(row, id, revision as string)
  if (current.state === 'published') return current
  if (row.discarded) throw new HttpError(HTTP_STATUS.conflict, 'Content draft was discarded. Save it again before publishing.')
  const now = Date.now()
  const record: StudioRecord = { ...current, state: 'published', updatedAt: now, publishedAt: now }
  const etag = row._etag
  if (!etag) throw new Error('Invalid content studio record.')
  try { await withCosmosRetry(() => container().item(row.id, partition).replace({ ...row, record }, { accessCondition: { type: 'IfMatch', condition: etag } })) }
  catch (error) {
    if (!isPreconditionFailedError(error) && !isConflictError(error)) throw error
    const latest = await readDocument(id, revision as string)
    if (latest) {
      const verified = decoded(latest, id, revision as string)
      if (verified.state === 'published') return verified
    }
    return conflict()
  }
  return record
}

/** Retain immutable artwork for existing racer references; only hide the draft. */
export async function deleteStudio(id: unknown, revision: unknown): Promise<void> {
  checkKey(id, revision)
  const row = await readDocument(id, revision as string)
  if (!row) throw new HttpError(HTTP_STATUS.notFound, 'Content revision not found.')
  const record = decoded(row, id, revision as string)
  if (record.state === 'published') throw new HttpError(HTTP_STATUS.conflict, 'Published content cannot be discarded.')
  if (row.discarded) return
  const etag = row._etag
  if (!etag) throw new Error('Invalid content studio record.')
  try { await withCosmosRetry(() => container().item(row.id, partition).replace({ ...row, discarded: true }, { accessCondition: { type: 'IfMatch', condition: etag } })) }
  catch (error) {
    if (!isPreconditionFailedError(error) && !isConflictError(error)) throw error
    const latest = await readDocument(id, revision as string)
    if (latest && decoded(latest, id, revision as string).state === 'draft' && latest.discarded) return
    return conflict()
  }
}
