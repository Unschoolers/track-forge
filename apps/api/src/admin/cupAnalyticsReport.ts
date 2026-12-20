import type { Container, FeedOptions } from '@azure/cosmos'
import type { CupAnalyticsReport } from '../../../../src/domain/race/cupAnalytics.js'
import { activeCupWeek } from '../cups/cupEffectiveSchedule.js'
import { createCupRepository } from '../cups/cupPartitionRepository.js'
import { partitionedCupArtifactsFrozen, readPartitionedCupGate } from '../cups/cupPartitionSchedule.js'
import { partitionSelection } from '../cups/cupPartitionParticipant.js'
import { cupPartitionId, usesCupPartition } from '../cups/cupStorageLocation.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { countReturningPlayers, summarizeCup, type CupAnalyticsEntry, type CupFinalAdmission } from './cupAnalyticsSummary.js'

const PARTITION = 'cup-analytics-v1'
const ID = 'latest'
const PAGE_SIZE = 200
const MAX_PAGES = 12
const LIMIT = 1_000
const DAYS_PER_WEEK = 7

const emptyReport: CupAnalyticsReport = {
  report: 'cup', caughtUpAt: null, current: null, previous: null, returningPlayers: null, limited: false,
}

// Project only the fields required for metrics. The source IDs stay in memory.
const entries = `c.userId, IS_DEFINED(c.row.roundIssued) AS issued, ARRAY(SELECT VALUE { "jobId": r.jobId, "receipt": { "timeMicros": r.receipt.timeMicros } } FROM r IN c.row.receipts) AS receipts, ` +
  'IIF(IS_ARRAY(c.row.completedAttemptIds), ARRAY_LENGTH(c.row.completedAttemptIds), 0) AS completed, IIF(IS_ARRAY(c.row.abandonedAttemptIds), ARRAY_LENGTH(c.row.abandonedAttemptIds), 0) AS abandoned, ' +
  'IS_DEFINED(c.row.abandoning) AS abandoning, IS_DEFINED(c.row.retired) AS retired, c.row.attempt.issuedAt AS issuedAt'

interface CupQuery {
  readonly kind: string
  readonly projection: string
  readonly revisionField: string
  readonly predicate?: string
}

async function cupRows<T>(store: Container, options: FeedOptions, revision: string, query: CupQuery): Promise<T[] | null> {
  const { projection, kind, revisionField, predicate = '' } = query
  const iterator = store.items.query<T>({
    query: `SELECT TOP ${LIMIT + 1} ${projection} FROM c WHERE c.kind = @kind AND ${revisionField} = @revision ${predicate}`,
    parameters: [{ name: '@kind', value: kind }, { name: '@revision', value: revision }],
  }, { ...options, maxItemCount: PAGE_SIZE })
  const rows: T[] = []
  for (let page = 0; page < MAX_PAGES && iterator.hasMoreResults(); page++) {
    const result = await withCosmosRetry(() => iterator.fetchNext())
    rows.push(...result.resources)
    if (rows.length > LIMIT) return null
  }
  return iterator.hasMoreResults() ? null : rows
}

async function snapshot(config: ApiConfig, week: number) {
  if (!usesCupPartition(week)) return
  const repository = createCupRepository(config, week)
  const gate = await readPartitionedCupGate(repository, week)
  if (!gate) return
  const selection = await partitionSelection(repository, gate)
  if (!isVerifiedCup(selection.snapshot)) return
  const { revision, effectiveWindow } = gate.document
  const store = cosmosContainer(config, 'cups')
  const options = { partitionKey: cupPartitionId(week), sessionToken: gate.sessionToken }
  const roundCount = selection.snapshot.trackIds.length
  const [participants, completions, finals] = await Promise.all([
    cupRows<CupAnalyticsEntry>(store, options, revision, {
      kind: 'official-cup-attempt', projection: entries, revisionField: 'c.row.attempt.revision',
    }),
    cupRows<{ id: string }>(store, options, revision, {
      kind: 'cup-completion-intent', projection: 'c.id', revisionField: 'c.revision',
    }),
    cupRows<CupFinalAdmission>(store, options, revision, {
      kind: 'official-cup-proof', projection: 'c.id, c.userId, c.receivedAt', revisionField: 'c.session.setup.cup.revision',
      predicate: `AND c.resolution.kind = 'projected' AND c.session.setup.cup.roundIndex = ${roundCount - 1}`,
    }),
  ])
  if (!participants || !completions || !finals) return null
  return summarizeCup({ week, ...effectiveWindow, roundCount, frozen: partitionedCupArtifactsFrozen(gate.document) },
    participants, completions.length, finals)
}

export async function projectCupAnalytics(config: ApiConfig, now: number) {
  const week = await activeCupWeek(config, now)
  const [current, previous] = await Promise.all([snapshot(config, week), snapshot(config, week - DAYS_PER_WEEK)])
  const report: CupAnalyticsReport = {
    report: 'cup', caughtUpAt: now, current: current?.summary ?? null, previous: previous?.summary ?? null,
    returningPlayers: current && previous ? countReturningPlayers(current.owners, previous.owners) : null,
    limited: current === null || previous === null,
  }
  const item = { id: ID, projection: PARTITION, ...report }
  const store = cosmosContainer(config, 'analytics')
  await withCosmosRetry(() => store.items.upsert(item))
}

export async function readCupAnalytics(store: Container): Promise<CupAnalyticsReport> {
  try {
    const { resource } = await withCosmosRetry(() => store.item(ID, PARTITION).read<CupAnalyticsReport>())
    if (!resource) return emptyReport
    const { report, caughtUpAt, current, previous, returningPlayers, limited } = resource
    return { report, caughtUpAt, current, previous, returningPlayers, limited }
  } catch (error) {
    if (isNotFoundError(error)) return emptyReport
    throw error
  }
}
