import type { KeyValueStore, TrackStore, ScoreStore } from '@/application/ports/storage'
import type { GhostRun } from '@/application/race/ghostReplay'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { readAccountInboxRetirements, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { asTrackId, type TrackId } from '@/domain/model'
import { personalHash, type PersonalSyncItem, type PersonalSyncKind } from './cloudProgress'
import type { PersonalSyncRetirement } from './cloudProgressWire'

export interface SyncScoreReader extends Pick<ScoreStore, 'forTrack'> {
  /** A failed storage read must stop sync even when the offline UI can display an empty list. */
  forSync?: ScoreStore['forTrack']
}

export function readSyncScores(scores: SyncScoreReader, trackId: TrackId) {
  return scores.forSync ? scores.forSync(trackId) : scores.forTrack(trackId)
}

export interface SyncGhostStore {
  syncRevision?(): number
  cloudRuns(): Readonly<Record<string, GhostRun>>
  /** Optional for older adapters; avoids cloning the full bank for one reconciliation key. */
  cloudRun?(key: string): GhostRun | null
  mergeCloudRun(key: string, value: unknown): boolean
}

export function readProtectedVersions(value: unknown): Set<string> {
  if (value === undefined) return new Set()
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string')) {
    throw new Error('Invalid sync checkpoint; local data kept.')
  }
  return new Set<string>(value)
}

/** Keep only proofs for currently authoritative remote versions. */
export function pruneReconciliationProofs(
  latest: ReadonlyMap<string, PersonalSyncItem>,
  proofs: Map<string, string>,
  protectedVersions?: Set<string>,
): boolean {
  const currentIds = new Set([...latest.values()].map(item => item.id))
  let changed = false
  for (const id of proofs.keys()) {
    if (!currentIds.has(id)) {
      proofs.delete(id)
      changed = true
    }
  }
  if (protectedVersions) for (const id of protectedVersions) {
    if (!currentIds.has(id)) {
      protectedVersions.delete(id)
      changed = true
    }
  }
  return changed
}

interface ReconciliationSources {
  owner: string
  storage: KeyValueStore
  tracks: Pick<TrackStore, 'find'>
  scores: SyncScoreReader
  ghosts: SyncGhostStore
  receivedGhosts: ReceivedChallengeGhostStore | undefined
  pinned: ReadonlySet<string>
  protectedVersions: ReadonlySet<string>
  remoteRetirements: readonly PersonalSyncRetirement[]
  activeRetirements: () => Promise<ReadonlyMap<string, InboxTrackRetirement>>
}

/** Every refreshed retirement snapshot gets its own lookup. First matching alias wins. */
const ghostIndexes = new WeakMap<ReadonlyMap<string, InboxTrackRetirement>, Map<string, InboxTrackRetirement>>()
function addGhostAliases(index: Map<string, InboxTrackRetirement>, row: InboxTrackRetirement): void {
  for (const source of Object.keys(row.ghostKeys)) {
    if (!index.has(source)) index.set(source, row)
  }
}

export function ghostRetirement(aliases: ReadonlyMap<string, InboxTrackRetirement>, key: string) {
  let index = ghostIndexes.get(aliases)
  if (!index) {
    index = new Map()
    for (const row of aliases.values()) addGhostAliases(index, row)
    ghostIndexes.set(aliases, index)
  }
  return index.get(key)
}

export function createReconciliationContext(sources: ReconciliationSources) {
  const { owner, storage, tracks, scores, ghosts, receivedGhosts, pinned, remoteRetirements, protectedVersions, activeRetirements } = sources
  async function trackContext(item: PersonalSyncItem): Promise<string | undefined> {
    const existing = tracks.find(asTrackId(item.key))
    const alias = existing ? undefined : (await activeRetirements()).get(item.key)
    if (!pinned.has(item.key) && !existing?.inboxCourse && !alias) {
      // A protected legacy challenge may outlive an intentionally deleted
      // canonical track. Persist that absence so ordinary sync does not
      // repeatedly fetch an obsolete source; explicit recovery bypasses it.
      return !existing && protectedVersions.has(item.id)
        ? personalHash(JSON.stringify(['canonical-track-deleted', item.id]))
        : undefined
    }
    const target = existing ?? (alias && tracks.find(alias.canonicalId))
    const received = target && receivedGhosts ? await receivedGhosts.list(owner, target.id) : []
    const replayState = [...received].sort((a, b) => a.messageId.localeCompare(b.messageId))
      .map(ghost => [ghost.messageId, ghost.content])
    return personalHash(JSON.stringify([target, alias, pinned.has(item.key), replayState,
      readAccountInboxRetirements(storage, owner)[item.key], remoteRetirements.filter(row => row.retirement.canonicalId === item.key)]))
  }

  // The durable proof is based on actual persisted data, not process-local revisions.
  // A different destination, local deletion, or changed replay cache invalidates it.
  const reconciliationContext = async (kind: PersonalSyncKind, item: PersonalSyncItem): Promise<string | undefined> => {
    if (kind === 'track') {
      return trackContext(item)
    }
    const aliases = await activeRetirements()
    if (kind === 'score') {
      const alias = aliases.get(item.key)
      return alias && personalHash(JSON.stringify([alias.canonicalId, alias.layoutHash, readSyncScores(scores, alias.canonicalId)]))
    }
    const alias = ghostRetirement(aliases, item.key)
    if (!alias) return undefined
    const destination = alias.ghostKeys[item.key]
    if (!destination) return undefined
    const run = ghosts.cloudRun ? ghosts.cloudRun(destination) : ghosts.cloudRuns()[destination]
    return personalHash(JSON.stringify([destination, alias.layoutHash, run]))
  }
  return reconciliationContext
}
