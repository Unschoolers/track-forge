import type { OperationInput } from '@azure/cosmos'
import { adjustedCupWindow } from '../../../../src/domain/race/cupCalendarAdjustment.js'
import { CUP_DIFFICULTIES, isWeeklyCupId, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { readLegacyCupLifecycle as readCupLifecycle } from '../cups/cupLifecycleStore.js'
import { readDedicatedCupCutover } from '../cups/cupCutoverEvidence.js'
import { withCupScheduleLock } from '../cups/cupScheduleLock.js'
import { createCupRepository } from '../cups/cupPartitionRepository.js'
import { readPartitionedCupGate } from '../cups/cupPartitionSchedule.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../cups/cupStorageLocation.js'
import { cupWeekPartition } from '../cups/historicalCupManifest.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { conditionalBatchDelete } from '../infrastructure/conditionalBatchDelete.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'
import { digest } from '../tracks/trackBackup.js'
import type { DatabaseMigration, MigrationPlan } from './migrationContract.js'
import { inspectResetRows, resetReceipt, resetRowDiagnostics, RESET_ROW_LIMIT, type ResetRow } from './futureCupResetPolicy.js'

const PREFIX = 'weekly-cup:'
const SAFETY_BUFFER_MS = 5 * 60_000
const DAY_MS = 86_400_000

function partitionWeek(value: string): number {
  const week = Number(value.slice(PREFIX.length))
  if (!isWeeklyCupId(week) || value !== cupWeekPartition(week))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup reset cursor or partition.')
  return week
}

async function nextPartition(config: ApiConfig, after: string | undefined): Promise<string | undefined> {
  if (after !== undefined) partitionWeek(after)
  const result = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<string>({
    query: 'SELECT TOP 1 VALUE c.userId FROM c WHERE STARTSWITH(c.userId, @prefix) AND c.userId > @after ORDER BY c.userId ASC',
    parameters: [{ name: '@prefix', value: PREFIX }, { name: '@after', value: after ?? PREFIX }],
  }, { maxItemCount: 1 }).fetchAll())
  const next = result.resources[0]
  if (next === undefined) return
  partitionWeek(next)
  if (next <= (after ?? PREFIX)) throw new Error('Cup reset cursor did not advance.')
  return next
}

async function partitionRows(config: ApiConfig, week: number): Promise<ResetRow[]> {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<ResetRow>({
    query: `SELECT TOP ${RESET_ROW_LIMIT + 1} * FROM c ORDER BY c.id ASC`,
  }, { partitionKey: cupWeekPartition(week), maxItemCount: RESET_ROW_LIMIT + 1 }).fetchAll())
  return result.resources
}

function gateBlockers(gate: Awaited<ReturnType<typeof readCupLifecycle>>, first: number) {
  return { advancePending: !!gate && gate.state.advanceToken !== null, advanceCommitted: !!gate?.state.committed,
    successorWriters: gate?.state.writers.filter(writer => writer.week >= first).length ?? 0 }
}

async function calendarEvidence(config: ApiConfig, week: number) {
  // Session is intentionally not promoted to Strong on a Session account.
  // The operator attests no activity; positive evidence below vetoes deletion.
  // Deploy/drain the legacy write fences before running this migration.
  const first = FIRST_PARTITIONED_CUP_WEEK
  const [calendar, boundary, preceding] = await Promise.all([
    readCupLifecycle(config, WEEKLY_CUP_START),
    readCupLifecycle(config, first - 7),
    week === first ? undefined : readCupLifecycle(config, week - 7),
  ])
  const adjustments = calendar?.state.calendarAdjustments ?? []
  const startsAt = Math.min(adjustedCupWindow(adjustments, first)?.startsAt ?? first * DAY_MS, first * DAY_MS)
  const blockers = {
    calendarAdjustedIntoEpoch: adjustments.some(item => item.week >= first),
    boundary: gateBlockers(boundary, first),
    preceding: gateBlockers(preceding, first),
  }
  const unsafe = blockers.calendarAdjustedIntoEpoch || Object.values(blockers.boundary).some(Boolean) ||
    Object.values(blockers.preceding).some(Boolean)
  return { startsAt, unsafe, blockers, calendarEtag: calendar?.etag ?? null, boundaryEtag: boundary?.etag ?? null,
    precedingEtag: preceding?.etag ?? null }
}

async function hasPlayerActivity(config: ApiConfig, week: number): Promise<boolean> {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<string>({
    query: 'SELECT TOP 1 VALUE c.id FROM c WHERE c.kind IN ("official-cup-attempt", "official-cup-completed-attempt", "official-cup-proof", "cup-podium-candidate") AND (c.week = @week OR c.attempt.week = @week OR c.row.attempt.week = @week)',
    parameters: [{ name: '@week', value: week }],
  }, { maxItemCount: 1 }).fetchAll())
  return result.resources.length > 0
}

async function hasScoreActivity(config: ApiConfig, week: number): Promise<boolean> {
  const partitions = ['weekly-v1', 'weekly-v2'].flatMap(board =>
    CUP_DIFFICULTIES.map(difficulty => digest(JSON.stringify(['casual-cup', board, difficulty, week]))))
  const records = cosmosContainer(config, 'records')
  const hits = await Promise.all(partitions.map(async partitionKey => {
    const result = await withCosmosRetry(() => records.items.query<string>({
      query: 'SELECT TOP 1 VALUE c.id FROM c',
    }, { partitionKey, maxItemCount: 1 }).fetchAll())
    return result.resources.length > 0
  }))
  return hits.some(Boolean)
}

function blockedPlan(next: string, reason: string, checks: Readonly<Record<string, unknown>>): MigrationPlan {
  const week = partitionWeek(next)
  return { next, operations: 0, outcome: 'blocked', counts: { eligibleDocuments: 0, blockedWeeks: 1 }, payload: null,
    diagnostics: { week, nominalStartUtc: new Date(week * DAY_MS).toISOString(), reason, checks } }
}

async function planWeek(config: ApiConfig, next: string, clock: () => number, phase: (name: string) => void): Promise<MigrationPlan> {
  const week = partitionWeek(next)
  const empty = { next, operations: 0, counts: { eligibleDocuments: 0, blockedWeeks: 0 }, payload: null }
  if (week < FIRST_PARTITIONED_CUP_WEEK) return { ...empty, outcome: 'skipped', diagnostics: { week, reason: 'legacyWeekPreserved' } }
  phase('inspect-future-partition')
  const rows = await partitionRows(config, week)
  const inspection = inspectResetRows(week, rows)
  if (inspection.blocked) return blockedPlan(next, 'partitionIneligible', resetRowDiagnostics(week, rows))
  if (!inspection.deletions.length) return { ...empty, outcome: 'no-change', diagnostics: { week, reason: 'nothingToReset' } }
  phase('check-effective-calendar')
  const calendar = await calendarEvidence(config, week)
  const activationTooClose = clock() + SAFETY_BUFFER_MS >= calendar.startsAt
  if (calendar.unsafe || activationTooClose) return blockedPlan(next, 'calendarUnsafe', {
    effectiveEpochStartUtc: new Date(calendar.startsAt).toISOString(), activationTooClose,
    ...calendar.blockers,
  })
  phase('check-competition-activity')
  const [players, scores] = await Promise.all([hasPlayerActivity(config, week), hasScoreActivity(config, week)])
  if (players || scores) return blockedPlan(next, 'competitionActivity', { players, scores })
  const deletions = inspection.deletions
  return { next, operations: deletions.length, outcome: 'ready', counts: { eligibleDocuments: deletions.length, blockedWeeks: 0 },
    diagnostics: { week, effectiveEpochStartUtc: new Date(calendar.startsAt).toISOString(), ...resetRowDiagnostics(week, rows), players, scores },
    payload: { calendar, deletions } }
}

type ResetPayload = { readonly calendar: Awaited<ReturnType<typeof calendarEvidence>>; readonly deletions: readonly ResetRow[] }

async function commitReset(config: ApiConfig, plan: MigrationPlan, clock: () => number) {
  const { calendar, deletions } = plan.payload as ResetPayload
  if (clock() + SAFETY_BUFFER_MS >= calendar.startsAt)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup reset window ended. Review the calendar.')
  const week = partitionWeek(plan.next)
  const receipt = resetReceipt(week, deletions)
  const operations: OperationInput[] = [
    { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(receipt)) },
    ...deletions.map(row => conditionalBatchDelete(row.id, row._etag)),
  ]
  try {
    const result = await cosmosContainer(config, 'inbox').items.batch(operations, plan.next)
    const statuses = result.result?.map(item => item.statusCode) ?? []
    if (statuses.length === operations.length && statuses.every(isHttpSuccess))
      return { applied: deletions.length, counts: { deletedDocuments: deletions.length, rollbackReceipts: 1 }, diagnostics: { week, rollbackReceiptCreated: true } }
    if (statuses.some(code => code === HTTP_STATUS.conflict || code === HTTP_STATUS.notFound || code === HTTP_STATUS.preconditionFailed))
      throw new HttpError(HTTP_STATUS.conflict, 'Cup reset changed; rerun the dry run.')
    throw new Error('Cup reset transaction failed.')
  } catch (error) {
    if (isConflictError(error) || isNotFoundError(error) || isPreconditionFailedError(error))
      throw new HttpError(HTTP_STATUS.conflict, 'Cup reset changed; rerun the dry run.')
    // Never retry an ambiguous destructive batch. Its atomic receipt allows a
    // fresh dry run to distinguish committed deletion from remaining work.
    throw error
  }
}

async function requireResetPending(config: ApiConfig): Promise<void> {
  if (await readDedicatedCupCutover(config) || await readPartitionedCupGate(createCupRepository(config, FIRST_PARTITIONED_CUP_WEEK), FIRST_PARTITIONED_CUP_WEEK))
    throw new HttpError(HTTP_STATUS.gone, 'Future Cup reset retired after dedicated selection.')
}

export function createFutureCupReset(config: () => ApiConfig = getConfig, clock = Date.now): DatabaseMigration {
  return {
    async plan(after, phase) {
      phase('discover-cup-partition')
      const settings = config()
      await requireResetPending(settings)
      const next = await nextPartition(settings, after)
      return next === undefined ? undefined : planWeek(settings, next, clock, phase)
    },
    async apply(plan, phase) {
      const settings = config()
      return withCupScheduleLock(settings, { action: 'reset', week: partitionWeek(plan.next) }, async (beforeWrite, guard) => {
        if (guard.tail) throw new HttpError(HTTP_STATUS.gone, 'Future Cup reset retired after dedicated selection.')
        await requireResetPending(settings)
        const current = await planWeek(settings, plan.next, clock, phase)
        if (!current.operations || JSON.stringify(current) !== JSON.stringify(plan))
          throw new HttpError(HTTP_STATUS.conflict, 'Cup reset changed; rerun the dry run.')
        phase('commit-cup-reset')
        beforeWrite()
        return commitReset(settings, current, clock)
      })
    },
  }
}

export const futureCupReset = createFutureCupReset()
