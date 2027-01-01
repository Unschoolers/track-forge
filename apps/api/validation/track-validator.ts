import { MAX_CUP_ROUND_LAPS } from '@/domain/race/cupRoundSettings'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { encodeTrackFile } from '@/domain/track/trackFile'
import { attachRoadSplits } from '@/domain/track/roadSplits'
import { CUP_REPLAY_TRACK_LIMITS } from '@/domain/race/replayContract'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { buildOfficialCupTracks } from '@/domain/track/officialCupTracks'
import { proveInboxRetirement, flattenInboxRetirements, validRetirement, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { decodeTrack } from '@/domain/track/trackCodec'
import { challengeCourseLayout, hashCourseLayout, signedCourseFingerprint, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import { MAX_CROSSING_PAIR_CHECKS, parseSharedTrackImport } from '@/application/library/trackImport'
import { createCatalogPreview } from '@/domain/track/catalogPreview'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { validateTrack as validateRaceReadyTrack } from '@/domain/track/trackValidation'
import { MAX_ROAD_CONTROL_LENGTH, roadControlLength, totalRoadPathLength, roadPointsForPreview } from '@/domain/track/roadLength'
import { driftTrack, road } from '@/domain/race/driftLayouts'
import { mixedDriftGeometry, mixedDriftLayout } from '@/domain/race/mixedDriftLayout'
import type { Track } from '@/domain/model'

/** Same import codec and signature verifier as the game. No author claims. */
export async function validateTrack(content: string) {
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok) return { valid: false as const, reason: parsed.message }
  const track = parsed.track
  if (track.drift) return validateDriftTrack(track, track.drift, Boolean(parsed.signedSource))
  // Bound authored work before path construction. The game geometry service
  // builds from this same preview point selection.
  if (roadControlLength(track) > MAX_ROAD_CONTROL_LENGTH) {
    return { valid: false as const, reason: 'Track road exceeds the race work limit.' }
  }
  const points = roadPointsForPreview(track)
  if (!points.length && track.points.length) return { valid: false as const, reason: 'Track is not a complete race route.' }
  // Use the same full readiness contract as race setup, including route-kind
  // rules, checkpoints, jumps and all decoded track data.
  const path = attachRoadSplits(buildRoadPath(points, track.terrain, MAX_CROSSING_PAIR_CHECKS, track.routeKind, track.start?.reversed), track.splits)
  const readiness = validateRaceReadyTrack(track, path.totalLength, path)
  if (!readiness.ready) return { valid: false as const, reason: readiness.message }
  return { valid: true as const, track, name: track.name, routeKind: track.routeKind ?? 'circuit',
    course: courseIdentity(track), length: totalRoadPathLength(path),
    signatureVerified: Boolean(parsed.signedSource), signedReply: Boolean(parsed.signedChallengeSource),
    creatorGhostVerified: Boolean(track.creatorChallenge), preview: createCatalogPreview(path, track.environmentId) }
}

function validateDriftTrack(track: Track, rules: NonNullable<Track['drift']>, signatureVerified: boolean) {
  try {
    const driftLayout = mixedDriftGeometry(track, rules.laps, rules.seconds)
    const path = road(driftLayout)
    return { valid: true as const, track, name: track.name, routeKind: driftLayout.routeKind, driftLayout,
      course: courseIdentity(track), length: path.totalLength, signatureVerified, signedReply: false,
      creatorGhostVerified: false, preview: createCatalogPreview(path, track.environmentId) }
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof TypeError)) throw error
    return { valid: false as const, reason: 'Invalid Drift course.' }
  }
}

function driftCupExport(track: Track) {
  if (!track.drift || track.drift.laps > MAX_CUP_ROUND_LAPS) return
  try {
    const layout = mixedDriftLayout(track, track.drift.laps, track.drift.seconds)
    const course = { ...driftTrack(layout), name: track.name }
    return { name: track.name, content: encodeTrackFile(course), drift: track.drift,
      preview: createCatalogPreview(road(layout), course.environmentId) }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return undefined
  }
}

export async function preparePublishedDrift(content: string) {
  const parsed = await parseSharedTrackImport(content)
  return parsed.ok && parsed.signedSource ? driftCupExport(parsed.track) : undefined
}

/** Convert a current, authored cloud track to the ordinary export contract.
 * Imported/inbox courses are not the account's own creations. */
export async function prepareOwnedCupTrack(content: string, key: string) {
  const track = decodeTrack(JSON.parse(content) as unknown, 0)
  if (!track || track.id !== key || isSeededTrack(track) || track.origin === 'imported' ||
      track.inboxCourse || track.inboxChallengeOrigin || track.signedSource || track.signedChallengeSource) return undefined
  if (track.drift) return driftCupExport(track)
  const payload = { ...track }
  delete payload.creatorChallenge
  const exported = encodeTrackFile(payload)
  const result = await validateTrack(exported)
  if (!result.valid) return undefined
  return { content: exported, name: result.name, preview: result.preview }
}

let officialTracks: ReturnType<typeof buildOfficialCupTracks> | undefined

/** Export only the fixed, bundled Cup courses through the normal track codec. */
export function officialCupCourseExport(id: string): string | undefined {
  officialTracks ??= buildOfficialCupTracks()
  const { circuits, rallyFinale } = officialTracks
  const track = id === rallyFinale.id ? rallyFinale : circuits.find(course => course.track.id === id)?.track
  if (!track) return undefined
  return encodeTrackFile(track)
}

/** Audit all stored tracks, not just migration-eligible inbox copies. */
export async function inspectPrivateTrack(content: string, key: string, owner: string) {
  const track = decodeTrack(JSON.parse(content) as unknown, 0)
  if (!track || track.id !== key || isSeededTrack(track)) return undefined
  const layout = challengeCourseLayout(track)
  if (!layout) return undefined
  const imported = track.origin === 'imported'
  const inbox = track.inboxCourse ? 'canonical' : track.inboxChallengeOrigin?.owner === owner ? 'legacy' : 'none'
  const identity = imported ? await verifiedChallengeCourse(track) : undefined
  return { imported, inbox, numbered: imported && / \(\d+\)$/.test(track.name),
    layoutHash: await hashCourseLayout(layout), signedFingerprint: identity ? await signedCourseFingerprint(identity) : undefined,
    authoredId: identity?.authoredId, creatorId: imported ? identity?.creatorId : track.creator?.id,
    shortCode: track.shortCode, foreignInbox: !!track.inboxChallengeOrigin && track.inboxChallengeOrigin.owner !== owner }
}

/** Same-account repair, not proof of ownership for public publication. */
export async function verifyPrivateTrackRetirement(source: string, target: string, owner: string, sourceKey: string, targetKey: string) {
  const from = decodeTrack(JSON.parse(source) as unknown, 0)
  const to = decodeTrack(JSON.parse(target) as unknown, 0)
  if (!from || !to || from.id !== sourceKey || to.id !== targetKey || isSeededTrack(from) || isSeededTrack(to) ||
      (to.inboxChallengeOrigin && to.inboxChallengeOrigin.owner !== owner) ||
      (to.origin !== 'imported' && (!to.creator || !from.creator || to.creator.id !== from.creator.id))) return undefined
  return proveInboxRetirement(from, to, owner)
}

export function resolvePrivateRetirements(entries: Readonly<Record<string, unknown>>) {
  const rows: Record<string, InboxTrackRetirement> = Object.create(null)
  for (const [key, value] of Object.entries(entries)) {
    if (!validRetirement(value)) throw new Error('Invalid track retirement journal.')
    rows[key] = value
  }
  return flattenInboxRetirements(rows)
}

/** Validate against the final destination once, retaining only the exact signed replay. */
export async function extractRetiredReplay(source: string, target: string, owner: string, sourceKey: string, targetKey: string) {
  const proof = await verifyPrivateTrackRetirement(source, target, owner, sourceKey, targetKey)
  if (!proof) return { valid: false as const }
  const from = decodeTrack(JSON.parse(source) as unknown, 0)
  if (!from) return { valid: false as const }
  const origin = from.inboxChallengeOrigin
  if (!origin) return { valid: true as const, proof }
  const content = from.signedChallengeSource ?? from.signedSource
  if (!content || origin.owner !== owner) return { valid: false as const }
  return { valid: true as const, proof, replay: { messageId: origin.id, content } }
}

/** Reuse the same race-ready import validation; emit only public frozen course data. */
export async function prepareCupCourse(content: string, id: string) {
  const result = await validateTrack(content)
  if (!result.valid) return result
  if (result.track.drift) return { valid: false as const, reason: 'Cup track files must use the Race course format.' }
  const { track, length } = result
  if (roadControlLength(track) > CUP_REPLAY_TRACK_LIMITS.length || length > CUP_REPLAY_TRACK_LIMITS.length ||
      track.terrain.cells.length > CUP_REPLAY_TRACK_LIMITS.cells)
    return { valid: false as const, reason: 'Cup courses must stay within 40,000 road units and 8,000 terrain cells.' }
  return { valid: true as const, content: JSON.stringify(encodeStoredCourse(freezeCupCourse(track, id))) }
}

/** Project a previously validated, immutable Cup course into a bounded thumbnail. */
export function previewFrozenCupCourse(content: string, id: string) {
  const track = decodeTrack(JSON.parse(content) as unknown, 0)
  if (!track || track.id !== id || roadControlLength(track) > MAX_ROAD_CONTROL_LENGTH)
    throw new Error('Invalid frozen Cup course.')
  const points = roadPointsForPreview(track)
  if (!points.length) throw new Error('Invalid frozen Cup route.')
  const road = attachRoadSplits(buildRoadPath(points, track.terrain, MAX_CROSSING_PAIR_CHECKS, track.routeKind, track.start?.reversed), track.splits)
  return { name: track.name, preview: createCatalogPreview(road, track.environmentId) }
}


/** The frozen course has a Race-format wire envelope; restore its exact Drift
 * clock and laps before deriving permanent mastery identity. */
export function frozenDriftMasteryCourse(content: string, id: string, laps: number, seconds: number): string {
  const track = decodeTrack(JSON.parse(content) as unknown, 0)
  if (!track || track.id !== id || track.origin !== 'seeded') throw new Error('Invalid frozen Drift course.')
  return driftMasteryCourse(mixedDriftGeometry(track, laps, seconds))
}
