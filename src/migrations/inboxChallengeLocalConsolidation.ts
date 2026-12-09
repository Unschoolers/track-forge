import { canonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import { courseIdentity } from '@/application/race/raceRecords'
import type { CircuitCup, CupProgress } from '@/application/race/circuitCup'
import type { CupStore, KeyValueStore, LastRaceStore, PreferencesStore } from '@/application/ports/storage'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { ghostRaceKey } from '@/application/race/ghostReplay'
import { CAR_IDS, type Track, type TrackId } from '@/domain/model'
import { RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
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

export interface InboxTrackRetirement {
  readonly owner: string
  readonly canonicalId: TrackId
  readonly course: string
  readonly ghostKeys: Readonly<Record<string, string>>
}

function validRetirement(value: unknown): value is InboxTrackRetirement {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Partial<InboxTrackRetirement>
  return typeof row.owner === 'string' && !!row.owner && typeof row.canonicalId === 'string' && !!row.canonicalId &&
    typeof row.course === 'string' && !!row.course && !!row.ghostKeys && typeof row.ghostKeys === 'object' &&
    !Array.isArray(row.ghostKeys) && Object.values(row.ghostKeys).every(key => typeof key === 'string' && key.length <= 512)
}

export function readInboxRetirements(storage: KeyValueStore): Record<string, InboxTrackRetirement> {
  const raw: unknown = JSON.parse(storage.get(INBOX_RETIREMENTS_KEY) ?? '{}')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.values(raw).some(value => !validRetirement(value))) throw new Error('Invalid track retirement journal.')
  return raw as Record<string, InboxTrackRetirement>
}

function retirement(source: Track, target: Track): InboxTrackRetirement {
  const owner = source.inboxChallengeOrigin?.owner
  if (!owner) throw new Error('Retirement has no challenge owner.')
  const keys: Record<string, string> = {}
  for (const car of CAR_IDS) for (const laps of RACE_LAP_COUNTS) {
    keys[ghostRaceKey(source, { car, laps })] = ghostRaceKey(target, { car, laps })
  }
  return { owner, canonicalId: target.id, course: courseIdentity(target), ghostKeys: keys }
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
      const aliases = { ...readInboxRetirements(deps.storage), ...Object.fromEntries(merges.map(({ duplicate, canonical }) => [duplicate.id, retirement(duplicate, canonical)])) }
      requireWrite(deps.storage.set(INBOX_RETIREMENTS_KEY, JSON.stringify(aliases)), 'retirement journal')
    }
    const rewrites = verified.filter(track => !targets.has(track.id)).map(canonicalChallengeTrack)
    requireWrite(await deps.tracks.consolidateInboxTracks(rewrites, merges.map(merge => merge.duplicate)), 'track rows')
  } }
}
