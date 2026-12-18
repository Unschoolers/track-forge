import { createHash } from 'node:crypto'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { decodeStudioContent, decodeStudioThumbnail, decodeStudioRecord, decodeStudioSummary, type StudioContent, type StudioRecord } from '../../../../src/domain/contentStudio/catalog.js'

const partition = 'admin-content-studio-v1'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
  return JSON.stringify(value)
}
const address = (id: string, revision: string) => `${hash(id)}-${revision}`
const validRevision = (revision: unknown): revision is string => typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision)
const container = () => cosmosContainer(getConfig(), 'inbox')
interface Document { id: string; userId: string; kind: string; record: StudioRecord; _etag?: string; ttl: number }
function conflict(): never { throw new HttpError(HTTP_STATUS.conflict, 'Content changed. Reload and try again.') }
function decoded(row: Document, id: string, revision: string): StudioRecord {
  const record = decodeStudioRecord(row.record)
  if (!record || row.userId !== partition || row.kind !== 'admin-content-studio' || row.id !== address(id, revision) || record.content.id !== id || record.revision !== revision || hash(stable(record.content)) !== revision || !row._etag) throw new Error('Invalid content studio record.')
  return record
}
async function readDocument(id: string, revision: string): Promise<Document | undefined> {
  try { return (await withCosmosRetry(() => container().item(address(id, revision), partition).read<Document>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}
function checkKey(id: unknown, revision: unknown): asserts id is string {
  if (typeof id !== 'string' || !id || id.length > 200 || !validRevision(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid content revision.')
}
export async function listStudio(cursor?: string, search?: string) {
  const query = { query: `SELECT c.record.content.id AS id, c.record.content.kind AS kind, c.record.content.label AS label, c.record.content.rarity AS rarity, c.record.content.car AS car, c.record.revision AS revision, c.record.state AS state, c.record.updatedAt AS updatedAt, c.record.publishedAt AS publishedAt, c.record.thumbnail AS thumbnail FROM c WHERE c.kind = @kind AND (@search = '' OR CONTAINS(LOWER(c.record.content.label), @search) OR CONTAINS(LOWER(c.record.content.id), @search) OR CONTAINS(LOWER(c.record.content.kind), @search) OR CONTAINS(REPLACE(LOWER(c.record.content.kind), '-', ' '), @search)) ORDER BY c.record.updatedAt DESC`, parameters: [{ name: '@kind', value: 'admin-content-studio' }, { name: '@search', value: search ?? '' }] }
  const page = await withCosmosRetry(() => container().items.query(query, { partitionKey: partition, maxItemCount: 50, continuationTokenLimitInKB: 8, ...(cursor ? { continuationToken: cursor } : {}) }).fetchNext())
  if (page.continuationToken && page.continuationToken === cursor) throw new Error('Content Studio continuation did not advance.')
  return { items: page.resources.map(decodeStudioSummary), ...(page.continuationToken ? { nextCursor: page.continuationToken } : {}) }
}
export async function readStudio(id: unknown, revision: unknown): Promise<StudioRecord> {
  checkKey(id, revision)
  const row = await readDocument(id, revision as string)
  if (!row) throw new HttpError(HTTP_STATUS.notFound, 'Content revision not found.')
  return decoded(row, id, revision as string)
}
async function existingStudio(row: Document, id: string, revision: string, thumbnail: ReturnType<typeof decodeStudioThumbnail> | undefined): Promise<StudioRecord> {
  const current = decoded(row, id, revision)
  if (!thumbnail || current.thumbnail) return current
  const record = { ...current, thumbnail }
  const etag = row._etag
  if (!etag) throw new Error('Invalid content studio record.')
  try {
    await withCosmosRetry(() => container().item(row.id, partition).replace({ ...row, record }, { accessCondition: { type: 'IfMatch', condition: etag } }))
    return record
  } catch (error) {
    if (!isPreconditionFailedError(error) && !isConflictError(error)) throw error
    const latest = await readDocument(id, revision)
    if (!latest) return conflict()
    const verified = decoded(latest, id, revision)
    if (verified.thumbnail) return verified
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
