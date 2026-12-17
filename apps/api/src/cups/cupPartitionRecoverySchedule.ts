import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { FIRST_PARTITIONED_CUP_WEEK, usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { readPartitionedCupGate } from './cupPartitionSchedule.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { CupFinalizingError } from './cupEffectiveSchedule.js'
import { finalizePartitionedCup, recoverPartitionedCup } from './cupPartitionClosure.js'
import { recoverPartitionedHandoff } from './cupPartitionHandoff.js'

const CLOSED_WEEK_BUDGET = 2
type FailureReporter = (week: number, error: unknown) => void

/** Discovery is only a scheduling hint. Each worker reloads the gate and
 * uses its conditional mutation authority, never the query's absence. */
async function olderPage(config: ApiConfig, active: number, checked: boolean, limit: number): Promise<number[]> {
  const order = checked ? 'IS_DEFINED(c.recoveryCheckedAt) ORDER BY c.recoveryCheckedAt ASC' :
    'NOT IS_DEFINED(c.recoveryCheckedAt) ORDER BY c.state.week ASC'
  const result = await withCosmosRetry(() => cosmosContainer(config, 'cups').items.query<number>({
    query: `SELECT TOP ${limit} VALUE c.state.week FROM c WHERE c.id = @gate AND c.kind = @kind AND c.state.week >= @epoch AND c.state.week < @active AND ((NOT IS_DEFINED(c.state.finalization.frozenTimes) AND NOT IS_DEFINED(c.state.committed.frozenTimes)) OR (IS_DEFINED(c.outgoingHandoff) AND NOT IS_DEFINED(c.handoffAcknowledged))) AND ${order}`,
    parameters: [{ name: '@gate', value: 'lifecycle-v1' }, { name: '@kind', value: 'weekly-cup-lifecycle' },
      { name: '@epoch', value: FIRST_PARTITIONED_CUP_WEEK }, { name: '@active', value: active }],
  }, { maxItemCount: limit }).fetchAll())
  if (result.resources.length > limit || result.resources.some(week => !isWeeklyCupId(week) || !usesCupPartition(week) || week >= active))
    throw new Error('Invalid partitioned Cup recovery discovery.')
  return result.resources
}

async function olderWeeks(config: ApiConfig, active: number) {
  if (active === FIRST_PARTITIONED_CUP_WEEK) return []
  const fresh = await olderPage(config, active, false, CLOSED_WEEK_BUDGET)
  if (fresh.length >= CLOSED_WEEK_BUDGET) return fresh
  return [...fresh, ...await olderPage(config, active, true, CLOSED_WEEK_BUDGET - fresh.length)]
}

async function tryFinalize(config: ApiConfig, week: number, clock: () => number): Promise<boolean> {
  try {
    await finalizePartitionedCup(config, week, clock)
    return true
  } catch (error) {
    if (error instanceof CupFinalizingError) return false
    throw error
  }
}

async function recoverWeek(config: ApiConfig, week: number, clock: () => number, required: boolean, report: FailureReporter) {
  const manifest = await readCupManifest(config, week)
  if (!manifest && !required) return
  if (!manifest || !isVerifiedCup(manifest.snapshot)) throw new Error('Missing verified partitioned Cup manifest.')
  const gate = await readPartitionedCupGate(createCupRepository(config, week), week)
  if (!gate || gate.document.revision !== manifest.revision) throw new Error('Partitioned Cup recovery selection changed.')
  try { await recoverPartitionedHandoff(config, week, clock) }
  catch (error) { report(week, error) }
  const closed = clock() >= gate.document.effectiveWindow.endsAt
  if (closed && await tryFinalize(config, week, clock)) return
  await recoverPartitionedCup(config, week, clock)
  if (closed) await tryFinalize(config, week, clock)
}

async function markChecked(config: ApiConfig, week: number, now: number) {
  const repository = createCupRepository(config, week)
  const gate = await readPartitionedCupGate(repository, week)
  if (!gate) throw new Error('Partitioned Cup recovery gate disappeared.')
  const { document, etag } = gate
  const frozen = document.state.finalization?.frozenTimes !== undefined || document.state.committed?.frozenTimes !== undefined
  if (frozen && (!document.outgoingHandoff || document.handoffAcknowledged)) return
  const recoveryCheckedAt = Math.max(now, (document.recoveryCheckedAt ?? 0) + 1)
  // A definitive CAS conflict leaves discovery eligible for the next pass.
  // The marker certifies neither closure nor the absence of outstanding work.
  const next = { ...document, recoveryCheckedAt }
  await repository.commit([{ kind: 'replace', document: next, etag }])
}

async function maintainWeek(config: ApiConfig, week: number, active: number, clock: () => number, report: FailureReporter) {
  try { await recoverWeek(config, week, clock, week !== active, report) }
  catch (error) { report(week, error) }
  if (week === active) return
  try { await markChecked(config, week, clock()) }
  catch (error) { report(week, error) }
}

/** Always consider the active competition, then rotate a bounded number of
 * older unfinished partitions. No new scheduling or publication occurs. */
export async function maintainPartitionedCupRecovery(config: ApiConfig, active: number, report: FailureReporter, clock: () => number) {
  if (!usesCupPartition(active)) throw new Error('Legacy Cup cannot use partitioned recovery.')
  await maintainWeek(config, active, active, clock, report)
  const weeks = await olderWeeks(config, active)
  for (const week of new Set(weeks)) await maintainWeek(config, week, active, clock, report)
}
