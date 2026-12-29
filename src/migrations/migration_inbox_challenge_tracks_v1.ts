/**
 * One-time release migration. Keep destructive work out of normal library reads.
 * The caller must supply a durable transaction/journal implementation that
 * moves all dependent records before retiring a track. Never use ordinary
 * library delete here: it deletes scores instead of consolidating them.
 */
import { matchesLocalChallengeCourse, sameSignedChallengeCourse, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import { belongsToOtherInboxOwner } from '@/application/library/inboxTrackRetirements'
import type { KeyValueStore } from '@/application/ports/storage'
import type { Track } from '@/domain/model'

export const INBOX_CHALLENGE_MIGRATION_MARKER = 'trackforge-inbox-challenge-tracks-v1'

export interface ChallengeTrackMerge {
  readonly canonical: Track
  readonly duplicate: Track
}

function oldestFirst(left: Track, right: Track): number {
  return left.createdAt - right.createdAt || left.id.localeCompare(right.id)
}

async function indexCanonicalTracks(ordered: readonly Track[], pinned: ReadonlySet<string>, syncOwner: string | undefined,
  signed: { track: Track; course: NonNullable<Awaited<ReturnType<typeof verifiedChallengeCourse>>> }[], merges: ChallengeTrackMerge[]): Promise<void> {
  // Prefer the deterministic ID, then lexical ID, independently of device clocks.
  const canonicalRows = ordered.filter(track => track.inboxCourse).sort((a, b) =>
    Number(pinned.has(b.id)) - Number(pinned.has(a.id)) ||
    Number(b.id.startsWith('inbox-course-')) - Number(a.id.startsWith('inbox-course-')) || a.id.localeCompare(b.id))
  for (const track of canonicalRows) {
    const course = await verifiedChallengeCourse(track)
    if (!course) continue
    const canonical = syncOwner && signed.find(candidate => sameSignedChallengeCourse(course, candidate.course))?.track
    if (canonical && !pinned.has(track.id)) merges.push({ canonical, duplicate: track })
    else signed.push({ track, course })
  }
}

/** Only known inbox-created copies are eligible for physical retirement.
 * A separately imported marketplace/file copy or intentional fork is preserved. */
export async function planInboxChallengeTrackMigration(tracks: readonly Track[], localSigner?: string, syncOwner?: string, pinned: ReadonlySet<string> = new Set()): Promise<readonly ChallengeTrackMerge[]> {
  // Exclude other accounts before indexing either side, even when a matching ID is pinned.
  const ordered = tracks.filter(track => !belongsToOtherInboxOwner(track, syncOwner)).sort(oldestFirst)
  const originals = ordered.filter(track => track.origin !== 'imported')
  const signed: { track: Track; course: NonNullable<Awaited<ReturnType<typeof verifiedChallengeCourse>>> }[] = []
  const merges: ChallengeTrackMerge[] = []
  await indexCanonicalTracks(ordered, pinned, syncOwner, signed, merges)
  for (const track of ordered) {
    if (track.origin !== 'imported' || !track.inboxChallengeOrigin || !track.creatorChallenge) continue
    const course = await verifiedChallengeCourse(track)
    if (!course) continue
    const pinnedTarget = signed.find(candidate => pinned.has(candidate.track.id) && sameSignedChallengeCourse(course, candidate.course))?.track
    const canonical = pinnedTarget ?? originals.find(candidate => matchesLocalChallengeCourse(course, candidate, localSigner)) ??
      signed.find(candidate => sameSignedChallengeCourse(course, candidate.course))?.track
    if (canonical) merges.push({ canonical, duplicate: track })
    else signed.push({ track, course })
  }
  return merges
}

export interface InboxChallengeMigrationPort {
  readonly list: () => readonly Track[]
  /** Durably transfer exact challenge payloads, personal records and references,
   * record retirement aliases, then delete source rows. Must be idempotent. */
  consolidate(merges: readonly ChallengeTrackMerge[], syncOwner?: string): Promise<void>
}

/** Startup entry point. A failed transaction or marker write is retryable. */
export async function migrateInboxChallengeTracksV1(
  storage: KeyValueStore, repository: InboxChallengeMigrationPort, localSigner?: string,
): Promise<number> {
  if (storage.get(INBOX_CHALLENGE_MIGRATION_MARKER) === '1') return 0
  const merges = await reconcileRestoredInboxTracks(repository, localSigner)
  if (!storage.set(INBOX_CHALLENGE_MIGRATION_MARKER, '1')) throw new Error('Could not commit inbox challenge migration marker.')
  return merges.length
}

/** Cloud restoration may introduce old-format rows after the one-time startup pass. */
export async function reconcileRestoredInboxTracks(repository: InboxChallengeMigrationPort, localSigner?: string, syncOwner?: string, pinned: ReadonlySet<string> = new Set()): Promise<readonly ChallengeTrackMerge[]> {
  const tracks = repository.list()
  const hasLegacy = tracks.some(track => track.inboxChallengeOrigin && !belongsToOtherInboxOwner(track, syncOwner))
  if (!hasLegacy && !(syncOwner && tracks.some(track => track.inboxCourse))) return []
  const merges = await planInboxChallengeTrackMigration(tracks, localSigner, syncOwner, pinned)
  if (merges.length || hasLegacy) await repository.consolidate(merges, syncOwner)
  return merges
}
