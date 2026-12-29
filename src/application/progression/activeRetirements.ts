import type { KeyValueStore, TrackStore } from '@/application/ports/storage'
import { asTrackId } from '@/domain/model'
import { challengeCourseLayout, hashCourseLayout } from '@/application/library/challengeCourseIdentity'
import { belongsToOtherInboxOwner, INBOX_RETIREMENTS_KEY, inboxRetirementsForOwnerKey, readAccountInboxRetirements, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'

interface RevisionedTracks extends Pick<TrackStore, 'find'> {
  syncRevision?(): number
}

interface RemoteRetirement { readonly key: string }

export function createActiveRetirements(input: {
  owner: string
  storage: KeyValueStore
  tracks: RevisionedTracks
  pinned: ReadonlySet<string>
  remoteRetirements(): readonly RemoteRetirement[]
}): () => Promise<ReadonlyMap<string, InboxTrackRetirement>> {
  type Snapshot = readonly (string | number | null)[]
  type Aliases = ReadonlyMap<string, InboxTrackRetirement>
  let cached: { key: Snapshot; value: Aliases } | undefined
  let pending: { key: Snapshot; value: Promise<Aliases> } | undefined

  // Compare the stored journal strings directly instead of serializing them for every item.
  const same = (a: Snapshot | undefined, b: Snapshot) =>
    a !== undefined && a.length === b.length && a.every((value, index) => value === b[index])
  const stateKey = (): Snapshot | undefined => {
    const revision = input.tracks.syncRevision?.()
    if (revision === undefined) return undefined
    return [revision, input.storage.get(INBOX_RETIREMENTS_KEY),
      input.storage.get(inboxRetirementsForOwnerKey(input.owner)),
      input.pinned.size, ...input.pinned, ...input.remoteRetirements().map(row => row.key)]
  }

  const build = async (): Promise<ReadonlyMap<string, InboxTrackRetirement>> => {
    const active = new Map<string, InboxTrackRetirement>()
    const remoteKeys = new Set(input.remoteRetirements().map(row => row.key))
    const pinned = new Set(input.pinned)
    const layouts = new Map<string, string | undefined>()
    for (const [id, retirement] of Object.entries(readAccountInboxRetirements(input.storage, input.owner))) {
      if (retirement.owner !== input.owner || input.tracks.find(asTrackId(id))) continue
      if (pinned.has(id) || remoteKeys.has(retirement.canonicalId)) continue
      if (!layouts.has(retirement.canonicalId)) {
        const target = input.tracks.find(retirement.canonicalId)
        const layout = target && !belongsToOtherInboxOwner(target, input.owner) && challengeCourseLayout(target)
        layouts.set(retirement.canonicalId, layout ? await hashCourseLayout(layout) : undefined)
      }
      if (layouts.get(retirement.canonicalId) === retirement.layoutHash) active.set(id, retirement)
    }
    return active
  }

  const computeStable = async (): Promise<ReadonlyMap<string, InboxTrackRetirement>> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = stateKey()
      const value = await build()
      if (before === undefined) return value
      if (!same(stateKey(), before)) continue
      cached = { key: before, value }
      return value
    }
    throw new Error('Track retirement state changed during sync.')
  }

  return async () => {
    const key = stateKey()
    if (cached && same(key, cached.key)) return cached.value
    if (pending && same(key, pending.key)) return pending.value
    const value = computeStable()
    if (key === undefined) return value
    pending = { key, value }
    try { return await value }
    finally { if (pending?.value === value) pending = undefined }
  }
}
