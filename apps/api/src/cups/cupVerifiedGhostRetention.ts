import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { isVerifiedCup, VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { isDigest } from '../tracks/trackBackup.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { readCupLifecycle } from './cupLifecycleStore.js'
import { cupWeekPartition } from './historicalCupManifest.js'

import { CUP_REPLAY_RETENTION_MS } from './cupReplayRetentionPolicy.js'
const PAGE = 20
type Manifest = NonNullable<Awaited<ReturnType<typeof readCupManifest>>> & {
  readonly verifiedClosureComplete?: true
  readonly verifiedGhostRetentionComplete?: true
  readonly verifiedGhostRetentionCheckedAt?: number
}

export async function mayPruneVerifiedGhosts(config: ApiConfig, manifest: Manifest, now: number): Promise<boolean> {
  const { snapshot, revision } = manifest
  if (!isVerifiedCup(snapshot) || manifest.verifiedClosureComplete !== true || now < snapshot.endsAt + CUP_REPLAY_RETENTION_MS) return false
  const lifecycle = (await readCupLifecycle(config, snapshot.week, 'current'))?.state
  if (!lifecycle || lifecycle.writers.some(writer => writer.week === snapshot.week)) return false
  const closure = lifecycle.finalization ?? lifecycle.committed?.plan.previous
  const times = lifecycle.finalization?.frozenTimes ?? lifecycle.committed?.frozenTimes
  return closure?.week === snapshot.week && closure.revision === revision && times !== undefined
}

interface GhostRef {
  readonly id: string
  readonly userId: string
  readonly week: number
  readonly _etag: string
}

async function prunePage(config: ApiConfig, week: number): Promise<void> {
  const players = cosmosContainer(config, 'players')
  const result = await withCosmosRetry(() => players.items.query<GhostRef>({
    query: `SELECT TOP ${PAGE} c.id,c.userId,c.week,c._etag FROM c WHERE c.kind = @kind AND c.week = @week`,
    parameters: [{ name: '@kind', value: 'official-cup-round-ghost' }, { name: '@week', value: week }],
  }, { maxItemCount: PAGE }).fetchAll())
  for (const row of result.resources) {
    if (!isDigest(row.id) || !isPlayerId(row.userId) || row.week !== week || !row._etag)
      throw new Error('Invalid verified ghost retention reference.')
    try { await withCosmosRetry(() => players.item(row.id, row.userId).delete({ accessCondition: { type: 'IfMatch', condition: row._etag } })) }
    catch (error) { if (!isNotFoundError(error) && !isPreconditionFailedError(error)) throw error }
  }
  // A cross-partition Session discovery can lag. Never infer completeness from an empty page.
}

async function markChecked(config: ApiConfig, original: Manifest, now: number): Promise<void> {
  const week = original.snapshot.week
  const fresh = await readCupManifest(config, week, 'current') as Manifest | undefined
  if (!fresh || fresh.revision !== original.revision || fresh.verifiedClosureComplete !== true)
    throw new Error('Verified ghost retention revision changed.')
  const { _etag, ...document } = fresh
  try {
    await withCosmosRetry(() => cosmosContainer(config, 'inbox').item('manifest', cupWeekPartition(week)).replace(
      { ...document, verifiedGhostRetentionCheckedAt: Math.max(now, (fresh.verifiedGhostRetentionCheckedAt ?? 0) + 1) }, { accessCondition: { type: 'IfMatch', condition: _etag } }))
  } catch (error) { if (!isPreconditionFailedError(error)) throw error }
}

async function retentionWeek(config: ApiConfig, now: number, checked: boolean): Promise<number | undefined> {
  const order = checked ? 'IS_DEFINED(c.verifiedGhostRetentionCheckedAt) ORDER BY c.verifiedGhostRetentionCheckedAt ASC' :
    'NOT IS_DEFINED(c.verifiedGhostRetentionCheckedAt) ORDER BY c.snapshot.week ASC'
  const result = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<number>({
    query: `SELECT TOP 1 VALUE c.snapshot.week FROM c WHERE c.kind = @kind AND c.snapshot.scoring = @scoring AND c.verifiedClosureComplete = true AND NOT IS_DEFINED(c.verifiedGhostRetentionComplete) AND c.snapshot.endsAt <= @cutoff AND ${order}`,
    parameters: [{ name: '@kind', value: 'weekly-cup-manifest' }, { name: '@scoring', value: VERIFIED_CUP_SCORING },
      { name: '@cutoff', value: now - CUP_REPLAY_RETENTION_MS }],
  }, { maxItemCount: 1 }).fetchAll())
  return result.resources[0]
}

/** Rotate discovery across historical weeks. Never certify global absence from a Session query. */
export async function pruneVerifiedCupGhosts(config: ApiConfig, now = Date.now()): Promise<void> {
  const week = await retentionWeek(config, now, false) ?? await retentionWeek(config, now, true)
  if (week === undefined) return
  if (!isWeeklyCupId(week)) throw new Error('Invalid verified ghost retention week.')
  const manifest = await readCupManifest(config, week, 'current') as Manifest | undefined
  if (!manifest || !await mayPruneVerifiedGhosts(config, manifest, now)) return
  await prunePage(config, week)
  await markChecked(config, manifest, now)
}
