import { decodeTrack } from '@/domain/track/trackCodec'
import { challengeCourseLayout, hashCourseLayout, signedCourseFingerprint, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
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


/** Audit all stored tracks, not just migration-eligible inbox copies. */
export async function inspectPrivateTrack(content: string, key: string, owner: string) {
  const track = decodeTrack(JSON.parse(content) as unknown, 0)
  if (!track || track.id !== key) return undefined
  const layout = challengeCourseLayout(track)
  if (!layout) return undefined
  const imported = track.origin === 'imported'
  const inbox = track.inboxCourse ? 'canonical' : track.inboxChallengeOrigin?.owner === owner ? 'legacy' : 'none'
  const identity = imported ? await verifiedChallengeCourse(track) : undefined
  return { imported, inbox, numbered: imported && / \(\d+\)$/.test(track.name),
    layoutHash: await hashCourseLayout(layout), signedFingerprint: identity ? await signedCourseFingerprint(identity) : undefined }
}
