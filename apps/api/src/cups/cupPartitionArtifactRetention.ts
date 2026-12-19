import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { isDigest } from '../tracks/trackBackup.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository, type CupRepository, type CupWrite } from './cupPartitionRepository.js'
import { commitPartitionedCupMutation, partitionedCupArtifactsFrozen, type ObservedCupGate } from './cupPartitionSchedule.js'
import { readPartitionProof, requirePartitionGate } from './cupPartitionParticipant.js'
import { CUP_REPLAY_RETENTION_MS } from './cupReplayRetentionPolicy.js'

const PAGE_SIZE = 12
const GHOST = 'official-cup-round-ghost'
const PROOF = 'official-cup-proof'

interface ArtifactRef {
  readonly id: string
  readonly kind: string
  readonly userId: string
  readonly week: number
  readonly _etag: string
}

function validReference(row: ArtifactRef, week: number): boolean {
  return isDigest(row.id) && isPlayerId(row.userId) && row.week === week &&
    !!row._etag && (row.kind === GHOST || row.kind === PROOF)
}

async function artifactPage(repository: CupRepository, gate: ObservedCupGate) {
  const rows = await repository.query<ArtifactRef>({
    query: `SELECT TOP ${PAGE_SIZE} c.id,c.kind,c.userId,c.week,c._etag FROM c WHERE c.kind = @ghost OR (c.kind = @proof AND IS_DEFINED(c.resolution) AND NOT IS_DEFINED(c.tapePruned))`,
    parameters: [{ name: '@ghost', value: GHOST }, { name: '@proof', value: PROOF }],
  }, { sessionToken: gate.sessionToken, maxItemCount: PAGE_SIZE })
  if (rows.length > PAGE_SIZE || rows.some(row => !validReference(row, gate.document.state.week)))
    throw new Error('Invalid Cup artifact retention reference.')
  return rows
}

async function artifactWrite(repository: CupRepository, gate: ObservedCupGate, row: ArtifactRef): Promise<CupWrite | undefined> {
  if (row.kind === GHOST) return { kind: 'delete', id: row.id, etag: row._etag }
  const stored = await readPartitionProof(repository, { week: row.week, userId: row.userId }, row.id, gate.sessionToken)
  if (!stored || stored.etag !== row._etag) return
  if (!stored.job.resolution || stored.job.tapePruned) throw new Error('Cup retention requires a terminal tape.')
  return { kind: 'patch', id: row.id, etag: row._etag, body: {
    operations: [{ op: 'set', path: '/raw', value: '' }, { op: 'set', path: '/tapePruned', value: true }],
  } }
}

/** One bounded, conditional page after the exact closure is frozen. Keep
 * proof fingerprints and receipts so terminal retries remain idempotent. */
export async function prunePartitionedCupArtifactStep(config: ApiConfig, week: number, now: number): Promise<boolean> {
  const repository = createCupRepository(config, week)
  const gate = await requirePartitionGate(repository, week)
  const { document, etag } = gate
  if (document.artifactRetentionComplete) return true
  if (!partitionedCupArtifactsFrozen(document) || now < document.effectiveWindow.endsAt + CUP_REPLAY_RETENTION_MS) return false
  const rows = await artifactPage(repository, gate)
  if (!rows.length) {
    const complete = { ...document, artifactRetentionComplete: true as const }
    return repository.commit([{ kind: 'replace', etag, document: complete }])
  }
  const writes: CupWrite[] = []
  for (const row of rows) {
    const write = await artifactWrite(repository, gate, row)
    if (!write) return false
    writes.push(write)
  }
  await commitPartitionedCupMutation(repository, gate, document.state, writes)
  return false
}

/** Cross-partition discovery is only a scheduling hint; the observed gate
 * and its session token authorize every deletion and completion marker. */
export async function prunePartitionedCupArtifacts(config: ApiConfig, now = Date.now()): Promise<void> {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'cups').items.query<number>({
    query: 'SELECT TOP 1 VALUE c.state.week FROM c WHERE c.id = @gate AND IS_DEFINED(c.state.finalization.frozenTimes) AND NOT IS_DEFINED(c.artifactRetentionComplete) AND c.effectiveWindow.endsAt <= @cutoff ORDER BY c.state.week ASC',
    parameters: [{ name: '@gate', value: 'lifecycle-v1' }, { name: '@cutoff', value: now - CUP_REPLAY_RETENTION_MS }],
  }, { maxItemCount: 1 }).fetchAll())
  const week = result.resources[0]
  if (week === undefined) return
  if (result.resources.length !== 1 || !isWeeklyCupId(week) || !usesCupPartition(week)) throw new Error('Invalid Cup retention discovery.')
  await prunePartitionedCupArtifactStep(config, week, now)
}
