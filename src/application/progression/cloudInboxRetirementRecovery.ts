import type { KeyValueStore, TrackStore } from '@/application/ports/storage'
import type { Track } from '@/domain/model'
import { asTrackId } from '@/domain/model'
import { belongsToOtherInboxOwner, proveInboxRetirement, flattenInboxRetirements, saveInboxRetirements, readAccountInboxRetirements, releasePinnedInboxDestination, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { challengeCourseLayout, hashCourseLayout, matchingChallengeCourse, signedCourseFingerprint } from '@/application/library/challengeCourseIdentity'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { personalHash, type PersonalSyncRetirement, type ReceivedReplayReference } from './cloudProgressWire'
import { settledWindows } from './personalSyncWindows'
import { MAX_RECEIVED_GHOSTS_PER_TRACK, type ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'

interface RecoveryDependencies {
  readonly owner: string
  readonly storage: KeyValueStore
  readonly tracks: Pick<TrackStore, 'find'>
  readonly downloadReplay?: (reference: ReceivedReplayReference) => Promise<string>
  readonly consolidate?: (merges: readonly { canonical: Track; duplicate: Track }[], owner: string) => Promise<void>
  readonly check: () => void
  readonly received?: Pick<ReceivedChallengeGhostStore, 'list' | 'put'>
}

export function sameProof(a: InboxTrackRetirement, b: InboxTrackRetirement): boolean {
  return a.owner === b.owner && a.canonicalId === b.canonicalId && a.fingerprint === b.fingerprint &&
    a.layoutHash === b.layoutHash && Object.keys(a.ghostKeys).length === Object.keys(b.ghostKeys).length &&
    Object.entries(a.ghostKeys).every(([key, value]) => b.ghostKeys[key] === value)
}

function destination(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement): Track | undefined {
  const target = deps.tracks.find(proof.canonicalId)
  if (target && belongsToOtherInboxOwner(target, deps.owner)) return undefined
  if (!target && deps.tracks.find(asTrackId(row.key))) throw new Error('Retired track destination missing; source retained.')
  return target
}

async function applyMapping(deps: RecoveryDependencies, row: PersonalSyncRetirement, expected: InboxTrackRetirement, target: Track, restore: () => Promise<void>): Promise<void> {
  releasePinnedInboxDestination(deps.storage, expected)
  const stale = deps.tracks.find(asTrackId(row.key))
  if (stale) {
    if (!deps.consolidate || !await proveInboxRetirement(stale, target, deps.owner)) throw new Error('Local retired track changed; source retained.')
    deps.check()
    await deps.consolidate([{ canonical: target, duplicate: stale }], deps.owner)
    deps.check()
  }
  await restore()
  deps.check()
  const previous = readAccountInboxRetirements(deps.storage, deps.owner)[row.key]
  saveInboxRetirements(deps.storage, [[row.key, { ...expected,
    ghostKeys: { ...(previous?.canonicalId === target.id ? previous.ghostKeys : {}), ...expected.ghostKeys } }]])
}

/** A migrated tombstone is an authenticated server-verified alias. Recheck
 * the local destination and any stale local source before moving local data. */
async function migratedReplay(deps: RecoveryDependencies, row: PersonalSyncRetirement, target: Track): Promise<string | undefined> {
  if (!row.replay) return undefined
  if (!deps.received) throw new Error('Received ghost storage is unavailable.')
  const cached = await deps.received.list(deps.owner, target.id)
  const reference = row.replay
  const existing = cached.find(ghost => ghost.messageId === reference.messageId)
  if (existing && await personalHash(existing.content) === reference.hash) return undefined
  if (cached.length >= MAX_RECEIVED_GHOSTS_PER_TRACK && cached.every(ghost => ghost.messageId > reference.messageId)) return undefined
  deps.check()
  if (!deps.downloadReplay) throw new Error('Received replay synchronization unavailable.')
  return deps.downloadReplay(reference)
}

async function restoreMigratedReplay(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement, target: Track, content: string): Promise<void> {
  const reference = row.replay
  if (!reference || !deps.received || await personalHash(content) !== reference.hash) throw new Error('Invalid received replay.')
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok || !parsed.signedSource || !parsed.track.creatorChallenge) throw new Error('Invalid received replay signature.')
  const source: Track = { ...parsed.track, id: asTrackId(row.key), origin: 'imported', signedSource: parsed.signedSource,
    ...(parsed.signedChallengeSource ? { signedChallengeSource: parsed.signedChallengeSource } : {}),
    inboxChallengeOrigin: { owner: deps.owner, id: reference.messageId } }
  const identity = await matchingChallengeCourse(source, target)
  if (!identity || await signedCourseFingerprint(identity) !== proof.fingerprint) throw new Error('Received replay does not match the retired course.')
  deps.check()
  await deps.received.put({ owner: deps.owner, trackId: target.id, messageId: reference.messageId, content })
}

async function applyMigrated(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement, content: string | undefined): Promise<void> {
  deps.check()
  const target = destination(deps, row, proof)
  if (!target) return
  const layout = challengeCourseLayout(target)
  if (!layout || await hashCourseLayout(layout) !== proof.layoutHash) {
    if (deps.tracks.find(asTrackId(row.key))) throw new Error('Local retired track changed; source retained.')
    return
  }
  deps.check()
  const journal = readAccountInboxRetirements(deps.storage, deps.owner)
  const local = journal[row.key]
  if (!content && !deps.tracks.find(asTrackId(row.key)) && !journal[target.id] && local && sameProof(local, proof)) return
  await applyMapping(deps, row, proof, target, async () => {
    if (content) await restoreMigratedReplay(deps, row, proof, target, content)
  })
}

async function fetchRecovery(deps: RecoveryDependencies, row: PersonalSyncRetirement, proof: InboxTrackRetirement): Promise<string | undefined> {
  if (!row.migrated) throw new Error('Retired track migration is incomplete.')
  deps.check()
  const target = destination(deps, row, proof)
  if (!target) return undefined
  const layout = challengeCourseLayout(target)
  const content = layout && await hashCourseLayout(layout) === proof.layoutHash ? await migratedReplay(deps, row, target) : undefined
  return content
}

/** Download signed replays in bounded parallel windows, then apply in listing order. */
export async function recoverCloudInboxRetirements(deps: RecoveryDependencies, remote: readonly PersonalSyncRetirement[]): Promise<void> {
  if (!remote.length) return
  const flattened = flattenInboxRetirements(Object.fromEntries(remote.map(row => [row.key, row.retirement])))
  const proofFor = (row: PersonalSyncRetirement): InboxTrackRetirement => {
    const proof = flattened[row.key]
    if (!proof) throw new Error('Missing flattened track retirement.')
    return proof
  }
  for await (const { item: row, value } of settledWindows(remote, 2, row => fetchRecovery(deps, row, proofFor(row)))) {
    deps.check()
    await applyMigrated(deps, row, proofFor(row), value)
  }
}
