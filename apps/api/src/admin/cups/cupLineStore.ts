import type { PatchOperation } from '@azure/cosmos'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import { digest } from '../../tracks/trackBackup.js'

const PARTITION = 'admin-cup-lines-v1'
const KIND = 'admin-cup-line-job'
const TTL_DAYS = 30
const SECONDS_PER_DAY = 86_400
const TTL_SECONDS = TTL_DAYS * SECONDS_PER_DAY
const MS_PER_SECOND = 1000

export interface LineJobKey {
  readonly draftId: string
  readonly round: number
  readonly engineVersion: string
}

export interface LineJobSummary<Progress> {
  readonly status: 'queued' | 'running' | 'complete' | 'failed'
  readonly attempts: number
  readonly availableAt: number | null
  readonly progress?: Progress
}

export interface StoredLineJob<Progress> extends LineJobSummary<Progress> {
  readonly etag: string
  readonly expiresAt: number
  readonly checkpoint?: string
}

type LineUpdate<Progress> = Pick<StoredLineJob<Progress>, 'status' | 'attempts' | 'availableAt' | 'checkpoint' | 'progress'>
type UpdateGuard = 'due' | 'lease'

export interface LineStore<Progress> {
  now(): number
  create(key: LineJobKey): Promise<LineJobSummary<Progress> | undefined>
  read(key: LineJobKey): Promise<StoredLineJob<Progress> | undefined>
  update(key: LineJobKey, current: StoredLineJob<Progress>, change: LineUpdate<Progress>, guard?: UpdateGuard): Promise<string | undefined>
  summary(key: LineJobKey): Promise<LineJobSummary<Progress> | undefined>
  checkpoint(key: LineJobKey): Promise<string | undefined>
  due(engineVersion: string): Promise<LineJobKey[]>
  remove(key: LineJobKey): Promise<void>
}

interface LineDocument<Progress> extends Omit<StoredLineJob<Progress>, 'etag'>, LineJobKey {
  readonly id: string
  readonly userId: typeof PARTITION
  readonly kind: typeof KIND
  readonly ttl: number
}

const lineId = ({ draftId, round, engineVersion }: LineJobKey) => digest(JSON.stringify([KIND, draftId, round, engineVersion]))

function requireLineIdentity<Progress>(row: LineDocument<Progress> & { _etag: string }, key: LineJobKey, id: string): void {
  if (row.id !== id || row.kind !== KIND || row.userId !== PARTITION || !row._etag ||
      row.draftId !== key.draftId || row.round !== key.round || row.engineVersion !== key.engineVersion)
    throw new Error('Invalid stored Cup line identity.')
  if (!Number.isSafeInteger(row.expiresAt) || (row.checkpoint !== undefined && typeof row.checkpoint !== 'string'))
    throw new Error('Invalid stored Cup line job.')
}

function patchCondition(etag: string, guard?: UpdateGuard) {
  const condition = `FROM c WHERE c._etag = ${JSON.stringify(etag)} AND c.expiresAt > GetCurrentTimestamp()`
  if (guard === 'due') return `${condition} AND c.availableAt <= GetCurrentTimestamp()`
  if (guard === 'lease') return `${condition} AND c.availableAt > GetCurrentTimestamp()`
  return condition
}

function linePatch<Progress>(change: LineUpdate<Progress>, ttl: number): PatchOperation[] {
  const { attempts, availableAt, status, checkpoint, progress } = change
  const operations: PatchOperation[] = [
    { op: 'set', path: '/attempts', value: attempts },
    { op: 'set', path: '/availableAt', value: availableAt },
    { op: 'set', path: '/status', value: status },
    { op: 'set', path: '/ttl', value: ttl },
  ]
  if (checkpoint !== undefined) operations.push({ op: 'set', path: '/checkpoint', value: checkpoint })
  if (progress !== undefined) operations.push({ op: 'set', path: '/progress', value: progress })
  return operations
}

function remainingTtl(expiresAt: number, now: number): number {
  return Math.ceil((expiresAt - now) / MS_PER_SECOND)
}

export function createLineStore<Progress>(config: ApiConfig, clock = Date.now): LineStore<Progress> {
  const container = cosmosContainer(config, 'inbox')
  return {
    now: clock,
    async create(key) {
      const now = clock()
      const summary = { status: 'queued', attempts: 0, availableAt: now } satisfies LineJobSummary<Progress>
      const { draftId, round, engineVersion } = key
      const row: LineDocument<Progress> = { ...summary, draftId, round, engineVersion, id: lineId(key),
        userId: PARTITION, kind: KIND, expiresAt: now + TTL_SECONDS * MS_PER_SECOND, ttl: TTL_SECONDS }
      try {
        await withCosmosRetry(() => container.items.create(row))
        return summary
      }
      catch (error) {
        if (!isConflictError(error)) throw error
        return undefined
      }
    },
    async read(key) {
      const id = lineId(key)
      try {
        const { resource } = await withCosmosRetry(() => container.item(id, PARTITION).read<LineDocument<Progress>>())
        if (!resource) return undefined
        requireLineIdentity(resource, key, id)
        if (resource.expiresAt <= clock()) return undefined
        const { _etag, status, attempts, availableAt, expiresAt, checkpoint, progress } = resource
        return { etag: _etag, status, attempts, availableAt, expiresAt, checkpoint, progress }
      } catch (error) {
        if (!isNotFoundError(error)) throw error
        return undefined
      }
    },
    async update(key, current, change, guard) {
      const item = container.item(lineId(key), PARTITION)
      try {
        return await withCosmosRetry(async () => {
          const now = clock()
          if (now >= current.expiresAt || (guard === 'lease' && now >= (current.availableAt ?? 0))) return undefined
          // Evaluate the lease and revision on Cosmos as well, so a delayed request cannot outlive its lease.
          const response = await item.patch({
            condition: patchCondition(current.etag, guard),
            operations: linePatch(change, remainingTtl(current.expiresAt, now)),
          })
          const etag = response.etag || response.resource?._etag
          if (!etag) throw new Error('Missing Cup line update ETag.')
          return etag
        })
      } catch (error) {
        if (!isPreconditionFailedError(error) && !isNotFoundError(error)) throw error
        return undefined
      }
    },
    async summary(key) {
      const { resources } = await withCosmosRetry(() => container.items.query<LineJobSummary<Progress>>({
        query: 'SELECT TOP 1 c.status, c.attempts, c.availableAt, c.progress FROM c WHERE c.id = @id AND c.kind = @kind AND c.expiresAt > @now',
        parameters: [{ name: '@id', value: lineId(key) }, { name: '@kind', value: KIND }, { name: '@now', value: clock() }],
      }, { partitionKey: PARTITION }).fetchAll())
      return resources[0]
    },
    async checkpoint(key) {
      return (await this.read(key))?.checkpoint
    },
    async due(engineVersion) {
      const { resources } = await withCosmosRetry(() => container.items.query<LineJobKey>({
        query: 'SELECT TOP 2 c.draftId, c.round, c.engineVersion FROM c WHERE c.kind = @kind AND c.engineVersion = @engineVersion ' +
          'AND c.status IN ("queued", "running") AND IS_NUMBER(c.availableAt) AND c.availableAt <= @now AND c.expiresAt > @now ORDER BY c.availableAt',
        parameters: [{ name: '@kind', value: KIND }, { name: '@engineVersion', value: engineVersion }, { name: '@now', value: clock() }],
      }, { partitionKey: PARTITION }).fetchAll())
      return resources
    },
    async remove(key) {
      try { await withCosmosRetry(() => container.item(lineId(key), PARTITION).delete()) }
      catch (error) { if (!isNotFoundError(error)) throw error }
    },
  }
}
