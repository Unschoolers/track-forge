import { HTTP_STATUS } from '../http/httpStatus.js'
import type { Container, ItemDefinition, QueryIterator } from '@azure/cosmos'
import { COMMUNITY_REPORT_REASONS, type BlockedCreator } from '../../../../src/domain/community/publicContentPolicy.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { CREATOR_SUSPENSION_PARTITION as registry, type ModerationLookup, type Report, type ReportInput, type ReviewAction } from './moderationContracts.js'
export type { Report, ReportInput } from './moderationContracts.js'

const blockId = 'public-content-blocks-v1'
const maxBlocks = 200
const quotaId = 'public-content-report-quota-v1'
const maxReportsPerDay = 20
type Quota = { id: string; userId: string; day: number; count: number; _etag?: string }

type BlockList = { id: string; userId: string; kind: 'public-content-blocks'; creators: BlockedCreator[]; _etag?: string }
export function creatorSafetyKey(userId: string): string {
  return digest(JSON.stringify(['public-content-creator-v1', userId]))
}
export function reportSubmission(body: Record<string, unknown>, surface: 'track' | 'cup-entry' = 'track'): ReportInput {
  const { kind, reason, revision } = body
  const validReason = COMMUNITY_REPORT_REASONS.find(([code]) => code === reason)?.[0]
  if (Object.keys(body).length !== 3 || (kind !== surface && kind !== 'creator') || !validReason || !isDigest(revision)) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid community report.')
  }
  return { kind: kind === 'creator' ? 'creator' : surface, reason: validReason, revision }
}

export interface PublicContentSafety {
  blocked(userId: string): Promise<readonly BlockedCreator[]>
  suspended(creatorKey: string): Promise<boolean>
  suspendedAmong(keys: readonly string[]): Promise<ReadonlySet<string>>
  setBlock(userId: string, creator: BlockedCreator | string): Promise<void>
  report(userId: string, trackId: string, creatorKey: string, input: ReportInput, now: number): Promise<void>
}
async function read<T extends ItemDefinition>(container: Container, id: string, partition: string): Promise<T | undefined> {
  try { return (await withCosmosRetry(() => container.item(id, partition).read<T>())).resource }
  catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
}
function nextBlockedCreators(current: readonly BlockedCreator[], key: string, creator: BlockedCreator | string): BlockedCreator[] {
  const next = current.filter(entry => entry.key !== key)
  if (typeof creator !== 'string') next.push(creator)
  if (next.length > maxBlocks) throw new HttpError(HTTP_STATUS.conflict, 'You have reached the blocked creator limit.')
  return next
}

function creatorSafetyControls(players: Container) {
  const readBlocks = (userId: string) => read<BlockList>(players, blockId, userId)
  return {
    async blocked(userId: string): Promise<readonly BlockedCreator[]> {
      return (await readBlocks(userId))?.creators ?? []
    },
    async suspended(creatorKey: string): Promise<boolean> {
      return Boolean(await read(players, creatorKey, registry))
    },
    async suspendedAmong(keys: readonly string[]): Promise<ReadonlySet<string>> {
      if (!keys.length) return new Set()
      const result = await withCosmosRetry(() => players.items.query<string>({
        query: 'SELECT VALUE c.id FROM c WHERE c.kind = @kind AND ARRAY_CONTAINS(@keys, c.id)',
        parameters: [{ name: '@kind', value: 'public-content-suspension' }, { name: '@keys', value: keys }],
      }, { partitionKey: registry }).fetchAll())
      return new Set(result.resources)
    },
    async setBlock(userId: string, creator: BlockedCreator | string): Promise<void> {
      const key = typeof creator === 'string' ? creator : creator.key
      if (!isDigest(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid creator.')
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = await readBlocks(userId)
        const next = nextBlockedCreators(current?.creators ?? [], key, creator)
        if (!current && !next.length) return
        const row: BlockList = { id: blockId, userId, kind: 'public-content-blocks', creators: next }
        const etag = current?._etag
        try {
          if (etag) await withCosmosRetry(() => players.item(blockId, userId).replace(row, { accessCondition: { type: 'IfMatch', condition: etag } }))
          else await withCosmosRetry(() => players.items.create(row))
          return
        } catch (error) { if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error }
      }
      throw new HttpError(HTTP_STATUS.conflict, 'Blocked creators changed. Retry.')
    },
    async suspend(creatorKey: string): Promise<void> {
      try {
        await withCosmosRetry(() => players.items.create({ id: creatorKey, userId: registry, kind: 'public-content-suspension' }))
      } catch (error) { if (!isConflictError(error)) throw error }
    },
    async unsuspend(creatorKey: string): Promise<void> {
      try { await withCosmosRetry(() => players.item(creatorKey, registry).delete()) }
      catch (error) { if (!isNotFoundError(error)) throw error }
    },
  }
}

function reportBatchCommitted(statuses: readonly number[]): boolean {
  if (statuses.length === 2 && statuses.every(code => code >= 200 && code < 300)) return true
  if (!statuses.some(code => code === 409 || code === 412)) throw new Error('Community report transaction failed.')
  return false
}

function nextReportQuota(quota: Quota | undefined, userId: string, day: number) {
  const count = quota?.day === day ? quota.count : 0
  if (count >= maxReportsPerDay) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Daily reporting limit reached. Try again tomorrow.')
  const resourceBody: Quota = { id: quotaId, userId, day, count: count + 1 }
  return quota?._etag ? { operationType: 'Replace' as const, id: quotaId, ifMatch: quota._etag, resourceBody }
    : { operationType: 'Create' as const, resourceBody }
}

function reportSubmissionControls(players: Container) {
  return {
    async report(userId: string, trackId: string, creatorKey: string, input: ReportInput, now: number): Promise<void> {
      const id = digest(JSON.stringify(['public-content-report', input.kind, trackId, input.revision, ...(input.cupBoardId ? [input.cupBoardId] : [])]))
      const row: Report = { id, userId, trackId, creatorKey, ...input, createdAt: now, type: 'public-content-report', review: 'pending' }
      const day = Math.floor(now / 86_400_000)
      for (let attempt = 0; attempt < 4; attempt++) {
        if (await read<Report>(players, id, userId)) return
        const quota = await read<Quota>(players, quotaId, userId)
        const update = nextReportQuota(quota, userId, day)
        try {
          const batch = await withCosmosRetry(() => players.items.batch([{ operationType: 'Create' as const, resourceBody: row }, update], userId))
          const statuses = batch.result?.map(item => item.statusCode) ?? []
          if (reportBatchCommitted(statuses)) return
        } catch (error) { if (!isConflictError(error) && !isPreconditionFailedError(error)) throw error }
      }
      throw new HttpError(HTTP_STATUS.conflict, 'Reports changed. Retry.')
    },
  }
}

async function collectPendingReports(iterator: QueryIterator<Report>): Promise<Report[]> {
  const reports: Report[] = []
  while (iterator.hasMoreResults()) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    // Cosmos SDK 4.10 can return undefined resources for an empty intermediate page (#39871).
    const rows = page.resources ?? []
    if (!Array.isArray(rows)) throw new Error('Invalid Cosmos moderation page.')
    for (const row of rows) reports.push(row)
  }
  return reports
}

function reportSafetyControls(players: Container) {
  return {
    async pending(): Promise<readonly Report[]> {
      const result = await withCosmosRetry(() => players.items.query<Report>({
        query: 'SELECT TOP 50 * FROM c WHERE c.type = @type AND c.review = @status ORDER BY c.createdAt ASC',
        parameters: [{ name: '@type', value: 'public-content-report' }, { name: '@status', value: 'pending' }],
      }, { maxItemCount: 50 }).fetchAll())
      return result.resources
    },
    // The dashboard aggregates the complete pending set, not just the oldest 50.
    async pendingAll(): Promise<readonly Report[]> {
      const iterator = players.items.query<Report>({
        query: 'SELECT c.id,c.userId,c.trackId,c.creatorKey,c.kind,c.reason,c.revision,c.cupBoardId,c.cupWeek,c.cupLegacy,c.createdAt,c.type,c.review,c.requestedReview FROM c WHERE c.type = @type AND c.review = @status ORDER BY c.createdAt ASC',
        parameters: [{ name: '@type', value: 'public-content-report' }, { name: '@status', value: 'pending' }],
      }, { maxItemCount: 100 })
      return collectPendingReports(iterator)
    },
    async pendingForCase(lookup: ModerationLookup): Promise<readonly Report[]> {
      const predicate = lookup.scope === 'creator'
        ? 'c.kind = @creatorKind AND c.creatorKey = @creatorKey AND (NOT IS_DEFINED(c.cupLegacy) OR c.cupLegacy = false)'
        : `(c.kind != @creatorKind OR c.cupLegacy = true) AND c.trackId = @trackId AND c.revision = @revision AND ${lookup.cupBoardId ? 'c.cupBoardId = @cupBoardId' : 'NOT IS_DEFINED(c.cupBoardId)'}`
      const parameters = [
        { name: '@type', value: 'public-content-report' }, { name: '@status', value: 'pending' },
        { name: '@creatorKind', value: 'creator' },
        ...(lookup.scope === 'creator' ? [{ name: '@creatorKey', value: lookup.creatorKey }] : [
          { name: '@trackId', value: lookup.trackId }, { name: '@revision', value: lookup.revision },
          ...(lookup.cupBoardId ? [{ name: '@cupBoardId', value: lookup.cupBoardId }] : []),
        ]),
      ]
      const iterator = players.items.query<Report>({
        query: `SELECT c.id,c.userId,c.trackId,c.creatorKey,c.kind,c.reason,c.revision,c.cupBoardId,c.cupWeek,c.cupLegacy,c.createdAt,c.type,c.review,c.requestedReview FROM c WHERE c.type = @type AND c.review = @status AND ${predicate}`,
        parameters,
      }, { maxItemCount: 100 })
      return collectPendingReports(iterator)
    },
    async byId(userId: string, id: string): Promise<Report | undefined> {
      const row = await read<Report>(players, id, userId)
      return row?.type === 'public-content-report' ? row : undefined
    },
    async reviewState(report: Report, patch: { review: Report['review']; requestedReview?: ReviewAction }): Promise<void> {
      const etag = report._etag
      if (!etag) throw new Error('Missing report concurrency token.')
      const { requestedReview: previous, ...base } = report
      void previous
      try {
        await withCosmosRetry(() => players.item(report.id, report.userId).replace({ ...base, ...patch }, {
          accessCondition: { type: 'IfMatch', condition: etag },
        }))
      } catch (error) { if (isPreconditionFailedError(error)) throw new HttpError(HTTP_STATUS.conflict, 'Report changed. Refresh the queue.'); throw error }
    },
  }
}

export function cosmosPublicContentSafety(config: ApiConfig) {
  const players = cosmosContainer(config, 'players')
  return { ...creatorSafetyControls(players), ...reportSubmissionControls(players), ...reportSafetyControls(players) }
}
