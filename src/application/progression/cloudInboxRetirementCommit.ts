import type { KeyValueStore, TrackStore } from '@/application/ports/storage'
import type { Track } from '@/domain/model'
import { asTrackId } from '@/domain/model'
import { createInboxRetirement, readAccountInboxRetirements, inboxRetirementsForOwnerKey } from '@/application/library/inboxTrackRetirements'
import { personalHash, type CloudProgressPort, type PersonalSyncItem } from './cloudProgress'
import { sameProof, matchesTarget } from './cloudInboxRetirementRecovery'

interface Dependencies {
  readonly cloud: CloudProgressPort
  readonly storage: KeyValueStore
  readonly owner: string
  readonly tracks: Pick<TrackStore, 'find'>
  readonly snapshots: ReadonlyMap<string, PersonalSyncItem>
  readonly decode: (content: unknown, key: string) => Promise<Track>
  readonly check: () => void
  readonly signal: AbortSignal | undefined
  readonly restoreGhost: (track: Track, id: Track['id']) => Promise<void>
}

/** Retire only immutable destinations with a completed local consolidation and
 * matching current cloud snapshots. A bounded pass is retryable on next sync. */
export async function commitCloudInboxRetirements(deps: Dependencies): Promise<number> {
  const { cloud, owner, snapshots, signal, check } = deps
  if (!cloud.previewInboxRetirement || !cloud.commitInboxRetirement || !cloud.downloadPersonal ||
      !cloud.uploadPersonal || !cloud.downloadRetiredTrack) return 0
  const aliases = readAccountInboxRetirements(deps.storage, owner)
  let retired = 0
  for (const [sourceKey, alias] of Object.entries(aliases)) {
    if (retired >= 5) break
    check()
    const sourceItem = snapshots.get(sourceKey)
    const targetItem = snapshots.get(alias.canonicalId)
    const target = deps.tracks.find(alias.canonicalId)
    if (!sourceItem || !targetItem || !target?.inboxCourse || deps.tracks.find(asTrackId(sourceKey))) continue
    const targetContent = JSON.stringify(target)
    if (await personalHash(targetContent) !== targetItem.hash) continue
    const snapshot = await cloud.downloadPersonal('track', sourceItem.id, signal)
    check()
    if (snapshot.key !== sourceKey || snapshot.hash !== sourceItem.hash) throw new Error('Track retirement snapshot changed.')
    const source = await deps.decode(JSON.parse(snapshot.content) as unknown, sourceKey)
    if (!await matchesTarget(source, target)) continue
    const expected = await createInboxRetirement(source, target, owner)
    if (expected.fingerprint !== alias.fingerprint || expected.layoutHash !== alias.layoutHash) continue
    check()
    if (source.inboxChallengeOrigin) await deps.restoreGhost(source, target.id)
    check()
    // Promote an unchanged legacy destination to an ETag-protected current row.
    const promoted = await cloud.uploadPersonal('track', target.id, targetContent, signal, targetItem.hash)
    check()
    if (promoted.key !== target.id || promoted.hash !== targetItem.hash || JSON.stringify(deps.tracks.find(target.id)) !== targetContent) {
      throw new Error('Track retirement destination changed.')
    }
    const request = { sourceKey, sourceHash: sourceItem.hash, targetKey: target.id, targetHash: promoted.hash }
    const preview = await cloud.previewInboxRetirement(request, signal)
    check()
    if (!sameProof(expected, preview)) throw new Error('Track retirement preview did not match local consolidation.')
    // Persist remote revision key aliases before the server source is retired.
    aliases[sourceKey] = { ...expected, ghostKeys: { ...alias.ghostKeys, ...expected.ghostKeys } }
    if (!deps.storage.set(inboxRetirementsForOwnerKey(owner), JSON.stringify(aliases))) throw new Error('Could not checkpoint cloud retirement.')
    check()
    const committed = await cloud.commitInboxRetirement(request, signal)
    check()
    if (!sameProof(expected, committed)) throw new Error('Track retirement acknowledgement changed.')
    const archive = await cloud.downloadRetiredTrack(sourceKey, signal)
    check()
    if (archive.key !== sourceKey || archive.sourceHash !== sourceItem.hash || !sameProof(expected, archive.retirement)) {
      throw new Error('Track retirement archive verification failed.')
    }
    retired++
  }
  return retired
}
