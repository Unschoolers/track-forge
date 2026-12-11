import { PatchOperationType, type OperationInput } from '@azure/cosmos'
import type { DatabaseMigration, MigrationPlan } from './migrationContract.js'
import { getConfig } from '../config.js'
import { cosmosContainer } from '../cloudCosmos.js'
import { createSyncStore, type SyncStore, type SyncDocument } from '../personalSyncStore.js'
import { archiveId, verifiedContent, type RetirementArchive } from '../inboxRetirementArchive.js'
import { extractRetiredReplay, resolvePrivateRetirements, type InboxRetirementProof } from '../publicationValidation.js'
import { discoverNextMigrationAccount, requireActiveAccount } from './migrationAccounts.js'
import { scanLatestSyncRows, readVerifiedSyncRow } from './trackLibraryScan.js'
import { findReceivedReplay, receivedReplayDocument } from '../receivedReplay.js'
import { isNotFoundError, withCosmosRetry } from '../cosmosErrors.js'
import { HttpError } from '../http.js'

type Replay = { messageId: string; content: string }
interface ArchivePlan {
  sourceId: string
  sourceEtag: string
  archiveId: string
  archiveEtag?: string
  outcome: 'migrated' | 'no-replay' | 'invalid' | 'missing'
  replay?: Replay
  createReplay?: boolean
  target?: { id: string; etag: string; hash: string }
}

function sameMapping(a: InboxRetirementProof, b: InboxRetirementProof): boolean {
  return a.owner === b.owner && a.canonicalId === b.canonicalId && a.fingerprint === b.fingerprint &&
    a.layoutHash === b.layoutHash && Object.keys(a.ghostKeys).length === Object.keys(b.ghostKeys).length &&
    Object.entries(a.ghostKeys).every(([key, target]) => b.ghostKeys[key] === target)
}

async function readArchive(store: SyncStore, id: string): Promise<RetirementArchive | undefined> {
  try { return (await withCosmosRetry(() => store.container.item(id, store.partition).read<RetirementArchive>())).resource }
  catch (error) { if (isNotFoundError(error)) return undefined; throw error }
}

function archiveContent(archive: RetirementArchive, maximum: number): string | undefined {
  // Only pure, deterministic decoding failures are discardable. SDK errors never enter here.
  try {
    const content = verifiedContent(archive, maximum)
    JSON.parse(content)
    return content
  } catch { return undefined }
}

async function planReplay(store: SyncStore, base: ArchivePlan, content: string, target: SyncDocument, proof: InboxRetirementProof, key: string): Promise<ArchivePlan> {
  const targetContent = verifiedContent(target, store.maximum)
  const result = await extractRetiredReplay(content, targetContent, store.userId, key, target.key)
  if (!result.valid || !sameMapping(result.proof, proof)) return { ...base, outcome: 'invalid' }
  if (!result.replay) return { ...base, outcome: 'no-replay' }
  let document: ReturnType<typeof receivedReplayDocument>
  try { document = receivedReplayDocument(store, result.replay.messageId, result.replay.content) }
  catch (error) { if (error instanceof HttpError && error.status === 413) return { ...base, outcome: 'invalid' }; throw error }
  const existing = await findReceivedReplay(store, result.replay.messageId)
  if (existing && existing.hash !== document.hash) throw new Error('Received replay changed; migration stopped.')
  return { ...base, outcome: 'migrated', replay: result.replay, createReplay: !existing }
}

async function planArchive(store: SyncStore, source: SyncDocument, proof: InboxRetirementProof, target: SyncDocument | undefined): Promise<ArchivePlan> {
  if (!source._etag || !source.retirement || !source.retiredSourceHash || source.retirement.owner !== store.userId) throw new Error('Invalid track retirement journal.')
  const id = archiveId(source.key, source.retiredSourceHash)
  const base: ArchivePlan = { sourceId: source.id, sourceEtag: source._etag, archiveId: id, outcome: 'missing' }
  const archive = await readArchive(store, id)
  if (!archive) return base
  if (!archive._etag || archive.id !== id || archive.kind !== 'personal-sync-migration-backup' ||
      archive.userId !== store.userId || archive.trackId !== store.partition || archive.key !== source.key) {
    throw new Error('Invalid retired track archive.')
  }
  const plan: ArchivePlan = { ...base, archiveEtag: archive._etag, outcome: 'invalid' }
  if (archive.hash !== source.retiredSourceHash || archive.canonicalId !== source.retirement.canonicalId) return plan
  const content = archiveContent(archive, store.maximum)
  if (!content || !target) return plan
  if (!target._etag) throw new Error('Missing private migration ETag.')
  return planReplay(store, { ...plan, target: { id: target.id, etag: target._etag, hash: target.hash } }, content, target, proof, source.key)
}

export function archiveOperations(store: SyncStore, plan: ArchivePlan): OperationInput[] {
  const operations: OperationInput[] = []
  if (plan.target) operations.push({ operationType: 'Patch', id: plan.target.id, ifMatch: plan.target.etag,
    resourceBody: { operations: [{ op: PatchOperationType.set, path: '/hash', value: plan.target.hash }] } })
  const replay = plan.replay ? receivedReplayDocument(store, plan.replay.messageId, plan.replay.content) : undefined
  if (replay && plan.createReplay) operations.push({ operationType: 'Create', resourceBody: { ...replay, payload: { ...replay.payload } } })
  operations.push({ operationType: 'Patch', id: plan.sourceId, ifMatch: plan.sourceEtag,
    resourceBody: { operations: [
      { op: PatchOperationType.set, path: '/retirementMigrated', value: true },
      ...(replay ? [{ op: PatchOperationType.set, path: '/retirementReplay', value: { messageId: replay.messageId, hash: replay.hash } }] : []),
    ] } })
  if (plan.archiveEtag) {
    // DeleteOperationInput has no ETag condition. Check the archive in the same
    // transaction before deleting it, so a changed archive aborts the batch.
    operations.push({ operationType: 'Patch', id: plan.archiveId, ifMatch: plan.archiveEtag,
      resourceBody: { operations: [{ op: PatchOperationType.set, path: '/retirementMigrationGuard', value: true }] } })
    operations.push({ operationType: 'Delete', id: plan.archiveId })
  }
  return operations
}

function countsFor(rows: readonly ArchivePlan[]) {
  return { migrated: rows.filter(row => row.outcome === 'migrated').length,
    noReplay: rows.filter(row => row.outcome === 'no-replay').length,
    invalid: rows.filter(row => row.outcome === 'invalid').length,
    missing: rows.filter(row => row.outcome === 'missing').length }
}

export const retireTrackArchives: DatabaseMigration = {
  async plan(after, phase): Promise<MigrationPlan | undefined> {
    const config = getConfig(), tracks = cosmosContainer(config, 'tracks')
    phase('discover-account')
    const owner = await discoverNextMigrationAccount(tracks, after)
    if (!owner) return undefined
    try { await requireActiveAccount(cosmosContainer(config, 'players'), owner) }
    catch (error) {
      if (!(error instanceof HttpError) || error.status !== 410) throw error
      return { next: owner, operations: 0, counts: { skippedAccounts: 1 }, payload: [] }
    }
    phase('plan-archive-migration')
    const store = createSyncStore(tracks, owner, 'track')
    const { latest } = await scanLatestSyncRows(store)
    const retired = [...latest.values()].filter(row => row.retirement)
    const aliases = await resolvePrivateRetirements(Object.fromEntries(retired.map(row => [row.key, row.retirement])))
    const rows: ArchivePlan[] = []
    for (const row of retired.filter(row => !row.retirementMigrated).sort((a, b) => a.key.localeCompare(b.key)).slice(0, 5)) {
      const source = await store.readCurrent(row.key)
      if (!source || source.hash !== row.hash || source.retirementMigrated) throw new HttpError(409, 'Private migration snapshot changed.')
      const proof = aliases[row.key]
      if (!proof) throw new Error('Invalid track retirement journal.')
      const info = latest.get(proof.canonicalId)
      const target = info && !info.retirement ? (await readVerifiedSyncRow(store, info)).snapshot : undefined
      rows.push(await planArchive(store, source, proof, target))
    }
    // One atomic migration per invocation: multiple rows may share a target or replay.
    const batch = rows.slice(0, 1)
    return { next: owner, operations: batch.length, payload: batch, counts: { accounts: 1,
      pendingArchives: retired.filter(row => !row.retirementMigrated).length, ...countsFor(rows) } }
  },
  async apply(plan, phase) {
    const config = getConfig(), owner = plan.next
    const store = createSyncStore(cosmosContainer(config, 'tracks'), owner, 'track')
    const rows = plan.payload as readonly ArchivePlan[]
    for (const row of rows) {
      await requireActiveAccount(cosmosContainer(config, 'players'), owner)
      phase('commit-archive-migration')
      const operations = archiveOperations(store, row)
      const result = await withCosmosRetry(() => store.container.items.batch(operations, store.partition))
      if (result.result?.length !== operations.length || !result.result.every(item => item.statusCode >= 200 && item.statusCode < 300)) {
        throw new HttpError(409, 'Private migration changed; retry synchronization.')
      }
    }
    return { applied: rows.length, counts: countsFor(rows) }
  },
}
