import type { KeyValueStore, TrackStore } from '@/application/ports/storage'
import type { Track } from '@/domain/model'
import { asTrackId } from '@/domain/model'
import { proveInboxRetirement, flattenInboxRetirements, saveInboxRetirements, readAccountInboxRetirements, releasePinnedInboxDestination, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { personalHash, type PersonalSyncRetirement } from './cloudProgressWire'
import { downloadWindows } from './personalSyncWindows'
import { MAX_RECEIVED_GHOSTS_PER_TRACK, type ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'

interface RecoveryDependencies {
  readonly owner: string
  readonly storage: KeyValueStore
  readonly tracks: Pick<TrackStore, 'find'>
  readonly decode: (content: unknown, key: string) => Promise<Track>
  readonly download: (key: string) => Promise<PersonalSyncRetirement & { content: string }>
  readonly restoreGhost: (track: Track, id: Track['id']) => Promise<void>
  readonly consolidate?: (merges: readonly { canonical: Track; duplicate: Track }[], owner: string) => Promise<void>
  readonly check: () => void
  readonly receipts: Map<string, string>
  readonly recoverMissing: boolean
  readonly checkpoint: () => void
  readonly received?: Pick<ReceivedChallengeGhostStore, 'list'>
}

export function sameProof(a: InboxTrackRetirement, b: InboxTrackRetirement): boolean {
  return a.owner === b.owner && a.canonicalId === b.canonicalId && a.fingerprint === b.fingerprint &&
    a.layoutHash === b.layoutHash && Object.keys(a.ghostKeys).length === Object.keys(b.ghostKeys).length &&
    Object.entries(a.ghostKeys).every(([key, value]) => b.ghostKeys[key] === value)
}

type Archive = PersonalSyncRetirement & { content: string }

function destination(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement): Track | undefined {
  const target = deps.tracks.find(proof.canonicalId)
  if (!target && deps.tracks.find(asTrackId(row.key))) throw new Error('Retired track destination missing; source retained.')
  return target
}

/** Receipts bind the original archive, the resolved alias and exact local destination. */
function receiptDigest(row: PersonalSyncRetirement, proof: InboxTrackRetirement, target: Track): Promise<string> {
  return personalHash(JSON.stringify([row, proof, target]))
}

async function replayPresent(deps: RecoveryDependencies, target: Track, messageId: string): Promise<boolean> {
  if (!messageId) return true
  if (!deps.received) return false
  const rows = await deps.received.list(deps.owner, target.id)
  // An older replay intentionally evicted by the bounded cache is not missing migration work.
  return rows.some(row => row.messageId === messageId) ||
    (rows.length >= MAX_RECEIVED_GHOSTS_PER_TRACK && rows.every(row => row.messageId > messageId))
}

async function alreadyRecovered(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement, target: Track): Promise<boolean> {
  if (deps.recoverMissing || deps.tracks.find(asTrackId(row.key))) return false
  const receipt = deps.receipts.get(row.key)
  if (typeof receipt !== 'string' || receipt[64] !== ':') return false
  const journal = readAccountInboxRetirements(deps.storage, deps.owner)
  const local = journal[row.key]
  if (!local || journal[target.id] || !sameProof(local, proof)) return false
  return receipt.slice(0, 64) === await receiptDigest(row, proof, target) &&
    await replayPresent(deps, target, receipt.slice(65))
}

async function fetchArchive(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement): Promise<Archive | undefined> {
  deps.check()
  const target = destination(deps, row, proof)
  if (!target || await alreadyRecovered(deps, row, proof, target)) return undefined
  deps.check()
  return deps.download(row.key)
}

async function applyArchive(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement, archive: Archive): Promise<void> {
  deps.check()
  const target = destination(deps, row, proof)
  if (!target) return
  if (archive.key !== row.key || archive.sourceHash !== row.sourceHash || !sameProof(archive.retirement, row.retirement)) {
    throw new Error('Track retirement changed; retry synchronization.')
  }
  const source = await deps.decode(JSON.parse(archive.content) as unknown, row.key)
  const expected = await proveInboxRetirement(source, target, deps.owner)
  if (!expected || !sameProof(expected, proof)) throw new Error('Track retirement proof does not match the signed archive.')
  deps.check()
  releasePinnedInboxDestination(deps.storage, expected)
  const stale = deps.tracks.find(asTrackId(row.key))
  if (stale) {
    if (!deps.consolidate || !await proveInboxRetirement(stale, target, deps.owner)) throw new Error('Local retired track changed; source retained.')
    deps.check()
    await deps.consolidate([{ canonical: target, duplicate: stale }], deps.owner)
    deps.check()
  }
  if (source.inboxChallengeOrigin) await deps.restoreGhost(source, target.id)
  deps.check()
  const previous = readAccountInboxRetirements(deps.storage, deps.owner)[row.key]
  saveInboxRetirements(deps.storage, [[row.key, { ...expected,
    ghostKeys: { ...(previous?.canonicalId === target.id ? previous.ghostKeys : {}), ...expected.ghostKeys } }]])
  const digest = await receiptDigest(row, proof, target)
  deps.check()
  deps.receipts.set(row.key, digest + ':' + (source.inboxChallengeOrigin?.id ?? ''))
  deps.checkpoint()
}

/** Download only unresolved archives in bounded parallel windows; apply and
 * checkpoint in listing order after all reads in the window settle. */
export async function recoverCloudInboxRetirements(deps: RecoveryDependencies, remote: readonly PersonalSyncRetirement[]): Promise<void> {
  if (!remote.length) return
  const flattened = flattenInboxRetirements(Object.fromEntries(remote.map(row => [row.key, row.retirement])))
  for await (const { item: row, value: archive } of downloadWindows(remote, 2, row => fetchArchive(deps, row, flattened[row.key]!))) {
    deps.check()
    if (archive) await applyArchive(deps, row, flattened[row.key]!, archive)
  }
}
