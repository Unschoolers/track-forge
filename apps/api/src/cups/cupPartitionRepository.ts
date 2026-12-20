import type { FeedOptions, OperationInput, QueryIterator, SqlQuerySpec } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { conditionalBatchDelete } from '../infrastructure/conditionalBatchDelete.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { isHttpSuccess } from '../http/httpStatus.js'
import { cupPartitionId } from './cupStorageLocation.js'

const MAX_BATCH_BYTES = 1_950_000
const MAX_BATCH_OPERATIONS = 100
const MAX_ITEM_BYTES = 1_900_000
type Document = { readonly id: string; readonly kind: string; readonly ttl?: number }
type Stored<T> = { readonly document: T; readonly etag: string; readonly sessionToken: string }
type Body = Extract<OperationInput, { operationType: 'Create' }>['resourceBody']

export type CupWrite =
  | { readonly kind: 'create'; readonly document: Document }
  | { readonly kind: 'replace'; readonly document: Document; readonly etag: string }
  | { readonly kind: 'delete'; readonly id: string; readonly etag: string }
  | { readonly kind: 'patch'; readonly id: string; readonly etag: string; readonly body: Extract<OperationInput, { operationType: 'Patch' }>['resourceBody'] }

type CupQueryOptions = Pick<FeedOptions, 'maxItemCount'> & { sessionToken: string }

/** One repository instance is bound to one nominal Cup. Cross-Cup or
 * player-inventory operations cannot accidentally join its transaction. */
export interface CupRepository {
  read<T extends Document>(id: string, sessionToken?: string): Promise<Stored<T> | undefined>
  query<T>(spec: SqlQuerySpec, options: CupQueryOptions): Promise<readonly T[]>
  queryIterator<T>(spec: SqlQuerySpec, options: CupQueryOptions): QueryIterator<T>
  commit(writes: readonly CupWrite[]): Promise<boolean>
}

function encode(document: Document, cupId: string): Body {
  const supplied = (document as Document & { cupId?: unknown }).cupId
  if (supplied !== undefined && supplied !== cupId) throw new Error('Cross-Cup transaction document.')
  if (!document.id || !document.kind) throw new Error('Invalid Cup document identity.')
  const value = JSON.stringify({ ...document, cupId, ttl: document.ttl ?? -1 })
  if (Buffer.byteLength(value, 'utf8') > MAX_ITEM_BYTES) throw new Error('Cup item exceeds storage budget.')
  return JSON.parse(value) as Body
}

function operation(write: CupWrite, cupId: string): OperationInput {
  if (write.kind === 'create') return { operationType: 'Create', resourceBody: encode(write.document, cupId) }
  if (!write.etag) throw new Error('Cup conditional mutation requires an ETag.')
  if (write.kind === 'delete') return conditionalBatchDelete(write.id, write.etag)
  if (write.kind === 'patch') return { operationType: 'Patch', id: write.id, ifMatch: write.etag, resourceBody: write.body }
  return { operationType: 'Replace', id: write.document.id, ifMatch: write.etag, resourceBody: encode(write.document, cupId) }
}

function conflict(error: unknown): boolean {
  return isConflictError(error) || isNotFoundError(error) || isPreconditionFailedError(error)
}

export function createCupRepository(config: ApiConfig, week: number): CupRepository {
  const cupId = cupPartitionId(week)
  const container = cosmosContainer(config, 'cups')
  const queryIterator = <T>(spec: SqlQuerySpec, options: CupQueryOptions) => {
    if (!options.sessionToken) throw new Error('Cup partition query requires its observed session token.')
    return container.items.query<T>(spec, { ...options, partitionKey: cupId })
  }
  return {
    async read<T extends Document>(id: string, observedSession?: string): Promise<Stored<T> | undefined> {
      try {
        const response = await withCosmosRetry(() => container.item(id, cupId).read<T & { cupId: string; _etag: string }>(observedSession ? { sessionToken: observedSession } : undefined))
        if (response.statusCode === 404 && response.resource === undefined) return
        const row = response.resource
        const sessionToken = response.headers['x-ms-session-token']
        if (!row || row.id !== id || row.cupId !== cupId || !row._etag ||
            typeof sessionToken !== 'string' || !sessionToken)
          throw new Error('Invalid Cup partition read or missing session token.')
        return { document: row, etag: row._etag, sessionToken }
      } catch (error) { if (!isNotFoundError(error)) throw error }
    },
    queryIterator,
    async query<T>(spec: SqlQuerySpec, options: CupQueryOptions): Promise<readonly T[]> {
      const result = await withCosmosRetry(() => queryIterator<T>(spec, options).fetchAll())
      return result.resources
    },
    async commit(writes) {
      if (writes.length < 1 || writes.length > MAX_BATCH_OPERATIONS) throw new Error('Invalid Cup transaction operation count.')
      const operations = writes.map(write => operation(write, cupId))
      if (Buffer.byteLength(JSON.stringify(operations), 'utf8') > MAX_BATCH_BYTES)
        throw new Error('Cup transaction exceeds storage budget.')
      try {
        // Do not blindly replay a mutation on an ambiguous acknowledgement.
        // The caller reloads deterministic IDs and the gate ETag to reconcile.
        const result = await container.items.batch(operations, cupId)
        const statuses = result.result?.map(item => item.statusCode) ?? []
        if (statuses.length === writes.length && statuses.every(isHttpSuccess)) return true
        if (statuses.some(status => status === 409 || status === 412 || status === 404)) return false
        throw new Error('Cup partition transaction failed.')
      } catch (error) { if (conflict(error)) return false; throw error }
    },
  }
}
