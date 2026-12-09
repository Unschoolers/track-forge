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

