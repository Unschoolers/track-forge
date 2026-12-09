import { canonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import { courseIdentity } from '@/application/race/raceRecords'
import type { CircuitCup, CupProgress } from '@/application/race/circuitCup'
import type { CupStore, KeyValueStore, LastRaceStore, PreferencesStore } from '@/application/ports/storage'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import type { Track, TrackId } from '@/domain/model'
import { createInboxRetirement, INBOX_RETIREMENTS_KEY, inboxRetirementsForOwnerKey, readInboxRetirements, readAccountInboxRetirements } from '@/application/library/inboxTrackRetirements'
import type { InboxChallengeMigrationPort } from './migration_inbox_challenge_tracks_v1'

interface Dependencies {
  readonly tracks: { list(): readonly Track[]; consolidateInboxTracks(rewrites: readonly Track[], retired: readonly Track[], snapshots?: readonly Track[]): Promise<boolean> }
  readonly ghosts: { consolidateTrack(from: Track, to: Track): boolean }
  readonly scores: { consolidateTrack(from: TrackId, to: TrackId): boolean }
  readonly received: ReceivedChallengeGhostStore
  readonly preferences: PreferencesStore
  readonly lastRace: LastRaceStore
  readonly cups: CupStore
  readonly storage: KeyValueStore
}

function requireWrite(ok: boolean, name: string): void {
  if (!ok) throw new Error('Could not persist inbox migration: ' + name)
}

function remapCup(cup: CircuitCup, map: (id: string) => string): CircuitCup {
  // Published/weekly proof uses immutable official identities; never rewrite it.
  if (cup.weeklyId !== undefined || !cup.trackIds) return cup
  return { ...cup, trackIds: cup.trackIds.map(map) }
}

function remapCupProgress(progress: CupProgress, map: (id: string) => string): CupProgress {
  return { ...progress, checkpoint: progress.checkpoint ? remapCup(progress.checkpoint, map) : null,
    ...(progress.lineup ? { lineup: progress.lineup.map(map) } : {}) }
}

async function storeReceived(deps: Dependencies, source: Track, target: Track): Promise<void> {
  const origin = source.inboxChallengeOrigin
  const content = source.signedChallengeSource ?? source.signedSource
  if (!origin || !content) throw new Error('Legacy challenge has no signed origin.')
  await deps.received.put({ owner: origin.owner, trackId: target.id, messageId: origin.id, content })
}

/** Source rows stay intact until all dependent writes and the retirement journal commit. */
export function localInboxConsolidation(deps: Dependencies): InboxChallengeMigrationPort {
  return { list: () => deps.tracks.list(), async consolidate(merges, syncOwner) {
    const targets = new Map(merges.map(merge => [merge.duplicate.id, merge.canonical]))
    const legacy = deps.tracks.list().filter(track => track.inboxChallengeOrigin)
    const verified: Track[] = []
    for (const track of legacy) {
      if (await verifiedChallengeCourse(track)) verified.push(track)
    }
    const map = (id: string): string => targets.get(id as TrackId)?.id ?? id
    // Oldest to newest ensures the bounded cache retains the latest challenges.
    verified.sort((a, b) => (a.inboxChallengeOrigin?.id ?? '').localeCompare(b.inboxChallengeOrigin?.id ?? ''))
    for (const track of verified) await storeReceived(deps, track, targets.get(track.id) ?? track)
    for (const { duplicate, canonical } of merges) {
      if (duplicate.inboxCourse && (!syncOwner || !deps.received.moveTrack)) throw new Error('Canonical track consolidation requires account and cache migration.')
      if (deps.received.moveTrack) await deps.received.moveTrack(duplicate.id, canonical.id, deps.lastRace.load()?.challenge?.id)
      requireWrite(deps.scores.consolidateTrack(duplicate.id, canonical.id), 'scores')
      requireWrite(deps.ghosts.consolidateTrack(duplicate, canonical), 'personal ghosts')
    }
    if (merges.length) {
      const prefs = deps.preferences.load()
      if (prefs.favoriteTrackIds) requireWrite(deps.preferences.save({ ...prefs, favoriteTrackIds: [...new Set(prefs.favoriteTrackIds.map(map))] }), 'favorites')
      const last = deps.lastRace.load()
      const replacement = last && targets.get(last.trackId)
      if (last && replacement && last.course === courseIdentity(replacement)) {
        requireWrite(deps.lastRace.save({ ...last, trackId: replacement.id }), 'last race')
      }
      requireWrite(deps.cups.save(remapCupProgress(deps.cups.load(), map)), 'cup lineup')
      const entries = await Promise.all(merges.map(async ({ duplicate, canonical }) =>
        [duplicate.id, await createInboxRetirement(duplicate, canonical, syncOwner)] as const))
      const legacyAliases = entries.filter(([id]) => !merges.find(merge => merge.duplicate.id === id)?.duplicate.inboxCourse)
      const aliases = { ...readInboxRetirements(deps.storage), ...Object.fromEntries(legacyAliases) }
      requireWrite(deps.storage.set(INBOX_RETIREMENTS_KEY, JSON.stringify(aliases)), 'retirement journal')
      if (syncOwner) {
        const account = { ...readAccountInboxRetirements(deps.storage, syncOwner), ...Object.fromEntries(entries.filter(([, row]) => row.owner === syncOwner)) }
        requireWrite(deps.storage.set(inboxRetirementsForOwnerKey(syncOwner), JSON.stringify(account)), 'account retirement journal')
      }
    }
    const rewrites = verified.filter(track => !targets.has(track.id)).map(canonicalChallengeTrack)
    requireWrite(await deps.tracks.consolidateInboxTracks(rewrites, merges.map(merge => merge.duplicate), [...verified, ...merges.map(merge => merge.canonical)]), 'track rows')
  } }
}
