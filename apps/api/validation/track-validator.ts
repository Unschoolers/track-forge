import { asTrackId } from '@/domain/model'
import { canonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { decodeTrack } from '@/domain/track/trackCodec'
import { matchesLocalChallengeCourse, sameSignedChallengeCourse, signedCourseFingerprint, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import { createInboxRetirement } from '@/application/library/inboxTrackRetirements'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { createCatalogPreview } from '@/domain/track/catalogPreview'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { validateTrack as validateRaceReadyTrack } from '@/domain/track/trackValidation'
import { MAX_ROAD_CONTROL_LENGTH, roadControlLength, roadPointsForPreview } from '@/domain/track/roadLength'

/** Same import codec and signature verifier as the game. No author claims. */
export async function validateTrack(content: string) {
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok) return { valid: false as const, reason: parsed.message }
  const track = parsed.track
  // Bound authored work before path construction. The game geometry service
  // builds from this same preview point selection.
  if (roadControlLength(track) > MAX_ROAD_CONTROL_LENGTH) {
    return { valid: false as const, reason: 'Track road exceeds the race work limit.' }
  }
  const points = roadPointsForPreview(track)
  if (!points.length && track.points.length) return { valid: false as const, reason: 'Track is not a complete race route.' }
  // Use the same full readiness contract as race setup, including route-kind
  // rules, checkpoints, jumps and all decoded track data.
  const road = buildRoadPath(points, track.terrain, 100_000, track.routeKind)
  const readiness = validateRaceReadyTrack(track, road.totalLength, road)
  if (!readiness.ready) return { valid: false as const, reason: readiness.message }
  return { valid: true as const, track, name: track.name, routeKind: track.routeKind ?? 'circuit',
    signatureVerified: Boolean(parsed.signedSource), signedReply: Boolean(parsed.signedChallengeSource),
    creatorGhostVerified: Boolean(track.creatorChallenge), preview: createCatalogPreview(road, track.environmentId) }
}

/** Verify the authoritative private snapshots, not the caller's assertion that two IDs match. */
export async function verifyInboxRetirement(source: string, target: string, owner: string) {
  const from = decodeTrack(JSON.parse(source) as unknown, 0)
  const to = decodeTrack(JSON.parse(target) as unknown, 0)
  if (!from || !to || from.id === to.id || (!from.inboxCourse && from.inboxChallengeOrigin?.owner !== owner)) return undefined
  const identity = await verifiedChallengeCourse(from)
  if (!identity) return undefined
  if (to.inboxCourse) {
    const canonical = await verifiedChallengeCourse(to)
    if (!canonical || !sameSignedChallengeCourse(identity, canonical)) return undefined
  } else if (!matchesLocalChallengeCourse(identity, to, identity.signer)) {
    // Both rows are in the same authenticated account. The exact authored ID,
    // creator credit and verified layout must match for an owned destination.
    return undefined
  }
  return createInboxRetirement(from, to, owner)
}

/** Classify only verified inbox courses, never by a player-supplied name or flag alone. */
export async function classifyInboxMigrationTrack(content: string, key: string, owner: string) {
  const track = decodeTrack(JSON.parse(content) as unknown, 0)
  if (!track || track.id !== key || track.origin !== 'imported') return undefined
  if (!track.inboxCourse && track.inboxChallengeOrigin?.owner !== owner) return undefined
  const identity = await verifiedChallengeCourse(track)
  if (!identity) return undefined
  return { fingerprint: await signedCourseFingerprint(identity), canonical: track.inboxCourse === true && !track.inboxChallengeOrigin }
}

/** Generate a verified destination without rewriting the legacy source. */
export async function buildInboxMigrationDestination(content: string, sourceKey: string, targetKey: string, owner: string): Promise<string | undefined> {
  const track = decodeTrack(JSON.parse(content) as unknown, 0)
  const identity = await classifyInboxMigrationTrack(content, sourceKey, owner)
  if (!track || !identity) return undefined
  if (sourceKey === targetKey) return identity.canonical ? content : undefined
  if (targetKey !== 'inbox-course-' + identity.fingerprint) return undefined
  return JSON.stringify({ ...canonicalChallengeTrack(track), id: asTrackId(targetKey), raceRevision: 0 })
}
