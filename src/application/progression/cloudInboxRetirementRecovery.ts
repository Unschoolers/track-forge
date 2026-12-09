import type { KeyValueStore, TrackStore } from '@/application/ports/storage'
import type { Track } from '@/domain/model'
import { asTrackId } from '@/domain/model'
import { createInboxRetirement, flattenInboxRetirements, inboxRetirementsForOwnerKey, readAccountInboxRetirements, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { matchesLocalChallengeCourse, sameSignedChallengeCourse, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import type { PersonalSyncRetirement } from './cloudProgressWire'

interface RecoveryDependencies {
  readonly owner: string
  readonly storage: KeyValueStore
  readonly tracks: Pick<TrackStore, 'find'>
  readonly decode: (content: unknown, key: string) => Promise<Track>
  readonly download: (key: string) => Promise<PersonalSyncRetirement & { content: string }>
  readonly restoreGhost: (track: Track, id: Track['id']) => Promise<void>
  readonly consolidate?: (merges: readonly { canonical: Track; duplicate: Track }[], owner: string) => Promise<void>
  readonly check: () => void
}

export function sameProof(a: InboxTrackRetirement, b: InboxTrackRetirement): boolean {
  return a.owner === b.owner && a.canonicalId === b.canonicalId && a.fingerprint === b.fingerprint &&
    a.layoutHash === b.layoutHash && Object.keys(a.ghostKeys).length === Object.keys(b.ghostKeys).length &&
    Object.entries(a.ghostKeys).every(([key, value]) => b.ghostKeys[key] === value)
}

export async function matchesTarget(source: Track, target: Track): Promise<boolean> {
  const identity = await verifiedChallengeCourse(source)
  if (!identity) return false
  if (!target.inboxCourse) return matchesLocalChallengeCourse(identity, target, identity.signer)
  const canonical = await verifiedChallengeCourse(target)
  return !!canonical && sameSignedChallengeCourse(identity, canonical)
}

/** Process authoritative aliases only after their destinations have been restored.
 * Do not upload, delete or acknowledge anything when verification is incomplete. */
export async function recoverCloudInboxRetirements(deps: RecoveryDependencies, remote: readonly PersonalSyncRetirement[]): Promise<void> {
  if (!remote.length) return
  const raw = Object.fromEntries(remote.map(row => [row.key, row.retirement]))
  const flattened = flattenInboxRetirements(raw)
  const local = readAccountInboxRetirements(deps.storage, deps.owner)
  for (const row of remote) {
    deps.check()
    const proof = flattened[row.key]!
    const target = deps.tracks.find(proof.canonicalId)
    if (!target) {
      if (deps.tracks.find(asTrackId(row.key))) throw new Error('Retired track destination missing; source retained.')
      continue // Respect intentionally deleted canonical tracks; archives remain recoverable.
    }
    const archive = await deps.download(row.key)
    deps.check()
    if (archive.key !== row.key || archive.sourceHash !== row.sourceHash || !sameProof(archive.retirement, row.retirement)) {
      throw new Error('Track retirement changed; retry synchronization.')
    }
    const source = await deps.decode(JSON.parse(archive.content) as unknown, row.key)
    if (!await matchesTarget(source, target)) throw new Error('Retired track destination changed; archive retained.')
    const expected = await createInboxRetirement(source, target, deps.owner)
    if (!sameProof(expected, proof)) throw new Error('Track retirement proof does not match the signed archive.')
    deps.check()
    const stale = deps.tracks.find(asTrackId(row.key))
    if (stale) {
      if (!deps.consolidate || !await matchesTarget(stale, target)) throw new Error('Local retired track changed; source retained.')
      deps.check()
      await deps.consolidate([{ canonical: target, duplicate: stale }], deps.owner)
      deps.check()
    }
    if (source.inboxChallengeOrigin) await deps.restoreGhost(source, target.id)
    deps.check()
    const after = readAccountInboxRetirements(deps.storage, deps.owner)
    const previous = after[row.key] ?? local[row.key]
    local[row.key] = { ...expected, ghostKeys: { ...(previous?.canonicalId === target.id ? previous.ghostKeys : {}), ...expected.ghostKeys } }
    const journal = flattenInboxRetirements({ ...after, ...local })
    if (!deps.storage.set(inboxRetirementsForOwnerKey(deps.owner), JSON.stringify(journal))) throw new Error('Could not persist cloud retirement.')
  }
}
