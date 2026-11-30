import { parseSharedTrackImport } from '@/application/library/trackImport'
import { roadControlLength, MAX_ROAD_CONTROL_LENGTH } from '@/domain/track/roadLength'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'

/** Same import codec and signature verifier as the game. No author claims. */
export async function validateTrack(content: string) {
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok) return { valid: false as const, reason: parsed.message }
  const track = parsed.track
  // Import may permit a draft or recoverable prefix; publication cannot.
  if (track.points.length < EDITOR_LIMITS.minimumPoints || roadControlLength(track) > MAX_ROAD_CONTROL_LENGTH) {
    return { valid: false as const, reason: 'Track is incomplete or exceeds the road work limit.' }
  }
  const road = buildRoadPath(track.points, EMPTY_TERRAIN, 100_000, track.routeKind)
  if (!Number.isFinite(road.totalLength) || road.totalLength < EDITOR_LIMITS.minimumTrackLength ||
      (track.routeKind !== 'point-to-point' && !road.closed)) {
    return { valid: false as const, reason: 'Track is not a complete race route.' }
  }
  return { valid: true as const, name: track.name, routeKind: track.routeKind ?? 'circuit',
    signatureVerified: Boolean(parsed.signedSource), signedReply: Boolean(parsed.signedChallengeSource) }
}
