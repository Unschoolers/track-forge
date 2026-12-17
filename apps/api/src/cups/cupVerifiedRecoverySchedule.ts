import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { isVerifiedCup, VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { cupWeekPartition } from './historicalCupManifest.js'
import { activeCupWeek, CupFinalizingError, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { finalizeVerifiedCup } from './cupFinalization.js'
import { FIRST_PARTITIONED_CUP_WEEK, usesCupPartition } from './cupStorageLocation.js'
import { maintainPartitionedCupRecovery } from './cupPartitionRecoverySchedule.js'
import { recoverCupProofs } from './cupVerifiedProofRecovery.js'

const CLOSED_WEEK_BUDGET = 2
type Manifest = NonNullable<Awaited<ReturnType<typeof readCupManifest>>>
interface RecoveryMarker {
  readonly verifiedRecoveryCheckedAt?: number
  readonly verifiedClosureComplete?: true
}

async function olderPage(config: ApiConfig, active: number, checked: boolean, limit: number): Promise<number[]> {
  const order = checked ? 'IS_DEFINED(c.verifiedRecoveryCheckedAt) ORDER BY c.verifiedRecoveryCheckedAt ASC' :
    'NOT IS_DEFINED(c.verifiedRecoveryCheckedAt) ORDER BY c.snapshot.week ASC'
  const result = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<number>({
    query: `SELECT TOP ${limit} VALUE c.snapshot.week FROM c WHERE c.kind = @kind AND c.snapshot.scoring = @scoring AND c.snapshot.week < @active AND NOT IS_DEFINED(c.verifiedClosureComplete) AND ${order}`,
    parameters: [{ name: '@kind', value: 'weekly-cup-manifest' }, { name: '@scoring', value: VERIFIED_CUP_SCORING },
      { name: '@active', value: active }],
  }, { maxItemCount: limit }).fetchAll())
  if (result.resources.some(week => !isWeeklyCupId(week) || week >= active)) throw new Error('Invalid verified Cup recovery discovery.')
  return result.resources
}

async function olderWeeks(config: ApiConfig, active: number): Promise<number[]> {
  const fresh = await olderPage(config, active, false, CLOSED_WEEK_BUDGET)
  if (fresh.length >= CLOSED_WEEK_BUDGET) return fresh
  return [...fresh, ...await olderPage(config, active, true, CLOSED_WEEK_BUDGET - fresh.length)]
}

async function markChecked(config: ApiConfig, original: Manifest, now: number, complete: boolean): Promise<void> {
  const week = original.snapshot.week
  const fresh = await readCupManifest(config, week, 'current') as (Manifest & RecoveryMarker) | undefined
  if (!fresh || fresh.revision !== original.revision) throw new Error('Verified Cup recovery revision changed.')
  if (fresh.verifiedClosureComplete) return
  const { _etag, ...document } = fresh
  const next = { ...document, verifiedRecoveryCheckedAt: Math.max(now, (fresh.verifiedRecoveryCheckedAt ?? 0) + 1),
    ...(complete ? { verifiedClosureComplete: true } : {}) }
  try {
    await withCosmosRetry(() => cosmosContainer(config, 'inbox').item('manifest', cupWeekPartition(week))
      .replace(next, { accessCondition: { type: 'IfMatch', condition: _etag } }))
  } catch (error) {
    if (!isPreconditionFailedError(error)) throw error
    // Concurrent manifest updates leave discovery eligible. The next pass
    // reads fresh state; a conflicting marker never certifies settlement.
  }
}

async function tryFinalize(config: ApiConfig, manifest: Manifest, clock: () => number): Promise<boolean> {
  try {
    await finalizeVerifiedCup(config, manifest.snapshot.week, manifest.revision, clock)
    return true
  } catch (error) {
    if (error instanceof CupFinalizingError) return false
    throw error
  }
}

async function recoverManifest(config: ApiConfig, manifest: Manifest, clock: () => number): Promise<boolean> {
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    revision: manifest.revision, snapshot: manifest.snapshot })
  const closed = clock() >= (selection.effectiveWindow ?? selection.snapshot).endsAt
  if (closed && await tryFinalize(config, manifest, clock)) return true
  await recoverCupProofs(config, manifest.snapshot.week, undefined, clock())
  return closed && await tryFinalize(config, manifest, clock)
}

type FailureReporter = (week: number, error: unknown) => void

async function maintainWeek(config: ApiConfig, week: number, active: number, clock: () => number, report: FailureReporter): Promise<void> {
  let manifest: Manifest | undefined
  let complete = false
  try {
    // Discovery may lag; recovery and finalization recheck their own authority.
    manifest = await readCupManifest(config, week)
    if (!manifest || !isVerifiedCup(manifest.snapshot)) return
    complete = await recoverManifest(config, manifest, clock)
  } catch (error) { report(week, error) }
  if (!manifest || week === active || !isVerifiedCup(manifest.snapshot)) return
  try { await markChecked(config, manifest, clock(), complete) }
  catch (error) { report(week, error) }
}

/** Active work is always considered independently of older blocked Cups.
 * Older verified manifests rotate durably; finalization is certified only by
 * its existing exact lifecycle snapshot, not the discovery marker. */
export async function maintainVerifiedCupRecovery(config: ApiConfig, report: FailureReporter, clock = Date.now): Promise<void> {
  const active = await activeCupWeek(config, clock())
  if (!isWeeklyCupId(active)) return
  if (usesCupPartition(active)) {
    try { await maintainPartitionedCupRecovery(config, active, report, clock) }
    catch (error) { report(active, error) }
  } else await maintainWeek(config, active, active, clock, report)
  const weeks = await olderWeeks(config, Math.min(active, FIRST_PARTITIONED_CUP_WEEK))
  for (const week of new Set(weeks)) await maintainWeek(config, week, active, clock, report)
}
