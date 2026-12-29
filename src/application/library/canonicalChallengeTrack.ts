import { asTrackId, type Track, type TrackId } from '@/domain/model'
import type { InboxChallengeOrigin } from '@/domain/progression/inboxChallengeOrigin'
import { matchesLocalChallengeCourse, sameSignedChallengeCourse, signedCourseFingerprint, verifiedChallengeCourse } from './challengeCourseIdentity'

/** The signed original remains available for provenance; the selected replay is session-only. */
export function canonicalChallengeTrack(track: Track): Track {
  const copy = { ...track }
  delete copy.creatorChallenge
  delete copy.signedChallengeSource
  delete copy.inboxChallengeOrigin
  return { ...copy, origin: 'imported', inboxCourse: true }
}

export async function findCanonicalChallengeTrack(source: Track, tracks: readonly Track[], signer?: string): Promise<Track | undefined> {
  const identity = await verifiedChallengeCourse(source)
  if (!identity) throw new Error('Challenge course signature is invalid.')
  const sorted = [...tracks].sort((a, b) => Number(!!b.shortCode) - Number(!!a.shortCode) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const owned = sorted.find(track => matchesLocalChallengeCourse(identity, track, signer))
  if (owned) return owned
  for (const track of sorted) {
    if (track.origin !== 'imported' || !track.signedSource) continue
    const candidate = await verifiedChallengeCourse(track)
    if (candidate && sameSignedChallengeCourse(identity, candidate)) return track
  }
  return undefined
}

/** An ephemeral projection retains the canonical ID but binds the exact target and reply. Never save it. */
export function selectReceivedChallenge(canonical: Track, source: Track, origin: InboxChallengeOrigin): Track {
  if (!source.creatorChallenge || !source.signedSource) throw new Error('Challenge replay unavailable.')
  // An owned or older copy can have different artwork. Use the signed
  // appearance for this race without changing the local course or its ID.
  const selected = { ...canonical, trees: source.trees, scenery: source.scenery ?? [] }
  delete selected.texturePaint
  delete selected.sceneryZones
  delete selected.cityscapeAppearance
  delete selected.kidsRoomAppearance
  delete selected.signedChallengeSource
  delete selected.inboxCourse
  return { ...selected, origin: 'imported', creatorChallenge: source.creatorChallenge, signedSource: source.signedSource,
    ...(source.texturePaint ? { texturePaint: source.texturePaint } : {}),
    ...(source.sceneryZones ? { sceneryZones: source.sceneryZones } : {}),
    ...(source.cityscapeAppearance ? { cityscapeAppearance: source.cityscapeAppearance } : {}),
    ...(source.kidsRoomAppearance ? { kidsRoomAppearance: source.kidsRoomAppearance } : {}),
    ...(source.signedChallengeSource ? { signedChallengeSource: source.signedChallengeSource } : {}), inboxChallengeOrigin: origin }
}

/** Stable identity for newly imported signed courses across devices. Existing
 * library IDs are preserved until their records can be migrated safely. */
export async function canonicalInboxTrackId(source: Track): Promise<TrackId> {
  const course = await verifiedChallengeCourse(source)
  if (!course) throw new Error('Challenge course signature is invalid.')
  return asTrackId(`inbox-course-${await signedCourseFingerprint(course)}`)
}
