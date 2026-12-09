import { canonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import { courseIdentity } from '@/application/race/raceRecords'
import type { CircuitCup, CupProgress } from '@/application/race/circuitCup'
import type { CupStore, KeyValueStore, LastRaceStore, PreferencesStore } from '@/application/ports/storage'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import type { Track, TrackId } from '@/domain/model'
import type { InboxChallengeMigrationPort } from './migration_inbox_challenge_tracks_v1'

export const INBOX_RETIREMENTS_KEY = 'trackforge-inbox-track-retirements-v1'

interface Dependencies {
  readonly tracks: { list(): readonly Track[]; consolidateInboxTracks(rewrites: readonly Track[], retired: readonly Track[]): Promise<boolean> }
  readonly ghosts: { consolidateTrack(from: Track, to: Track): boolean }
  readonly scores: { consolidateTrack(from: TrackId, to: TrackId): boolean }
  readonly received: ReceivedChallengeGhostStore
  readonly preferences: PreferencesStore
  readonly lastRace: LastRaceStore
  readonly cups: CupStore
  readonly storage: KeyValueStore
}

export function readInboxRetirements(storage: KeyValueStore): Record<string, string> {
  const raw: unknown = JSON.parse(storage.get(INBOX_RETIREMENTS_KEY) ?? '{}')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.values(raw).some(value => typeof value !== 'string' || !value)) throw new Error('Invalid track retirement journal.')
  return raw as Record<string, string>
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
  return { list: () => deps.tracks.list(), async consolidate(merges) {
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
      const aliases = { ...readInboxRetirements(deps.storage), ...Object.fromEntries(merges.map(({ duplicate, canonical }) => [duplicate.id, canonical.id])) }
      requireWrite(deps.storage.set(INBOX_RETIREMENTS_KEY, JSON.stringify(aliases)), 'retirement journal')
    }
    const rewrites = verified.filter(track => !targets.has(track.id)).map(canonicalChallengeTrack)
    requireWrite(await deps.tracks.consolidateInboxTracks(rewrites, merges.map(merge => merge.duplicate)), 'track rows')
  } }
}
