import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isDigest } from '../tracks/trackBackup.js'
import { CREATOR_SUSPENSION_PARTITION } from './moderationContracts.js'

const PAGE_SIZE = 25
const MS_PER_SECOND = 1_000
const MAX_QUERY_PAGES = 12

interface Suspension { id: string; _etag: string; _ts: number }

function isSuspensionRevision(value: unknown): value is string {
  // Cosmos generates a quoted opaque entity tag. Wildcards and lists are excluded.
  return typeof value === 'string' && /^"[a-zA-Z0-9_-]{1,80}"$/.test(value)
}

function suspensionQuery(config: ApiConfig, cursor: unknown) {
  if (cursor !== undefined && !isDigest(cursor)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid suspension page.')
  return cosmosContainer(config, 'players').items.query<Suspension>({
    query: `SELECT TOP ${PAGE_SIZE + 1} c.id,c._etag,c._ts FROM c WHERE c.kind = @kind
      ${cursor ? 'AND c.id > @cursor' : ''} ORDER BY c.id ASC`,
    parameters: [
      { name: '@kind', value: 'public-content-suspension' },
      ...(cursor ? [{ name: '@cursor', value: cursor }] : []),
    ],
  }, { partitionKey: CREATOR_SUSPENSION_PARTITION, maxItemCount: PAGE_SIZE + 1 })
}

function projectSuspension({ id, _etag, _ts }: Suspension) {
  if (!isDigest(id) || !isSuspensionRevision(_etag) || !Number.isSafeInteger(_ts) || _ts <= 0)
    throw new Error('Invalid suspension record.')
  return { creatorKey: id, revision: _etag, suspendedAt: _ts * MS_PER_SECOND }
}

export async function listCreatorSuspensions(config: ApiConfig, cursor: unknown) {
  const iterator = suspensionQuery(config, cursor)
  const rows: Suspension[] = []
  for (let pageCount = 0; iterator.hasMoreResults(); pageCount++) {
    if (pageCount === MAX_QUERY_PAGES) throw new Error('Suspension query did not complete.')
    const page = await withCosmosRetry(() => iterator.fetchNext())
    rows.push(...page.resources ?? [])
  }
  const page = rows.slice(0, PAGE_SIZE)
  const next = rows.length > PAGE_SIZE ? page.at(-1)?.id : undefined
  return { items: page.map(projectSuspension), ...(next ? { cursor: next } : {}) }
}

export async function reverseCreatorSuspension(config: ApiConfig, creatorKey: unknown, revision: unknown): Promise<[string, string]> {
  if (!isDigest(creatorKey) || !isSuspensionRevision(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid suspension.')
  const item = cosmosContainer(config, 'players').item(creatorKey, CREATOR_SUSPENSION_PARTITION)
  try {
    await withCosmosRetry(() => item.delete({ accessCondition: { type: 'IfMatch', condition: revision } }))
  } catch (error) {
    if (isPreconditionFailedError(error) || isNotFoundError(error))
      throw new HttpError(HTTP_STATUS.conflict, 'Suspension changed. Refresh suspended creators.')
    throw error
  }
  return [creatorKey, revision]
}
