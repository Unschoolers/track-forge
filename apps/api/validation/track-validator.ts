import { asTrackId } from '@/domain/model'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { proveInboxRetirement, flattenInboxRetirements, validRetirement, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { BrowserScoreRepository } from '@/infrastructure/storage/scoreRepository'
import { BrowserGhostRepository } from '@/infrastructure/storage/ghostRepository'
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

/** Reuse the game's validated best-score and best-replay rules, without browser I/O. */
export function mergePrivateRecords(kind: 'score' | 'ghost', key: string, contents: readonly string[]): string {
  const values = new Map<string, string>()
  const storage = { get: (id: string) => values.get(id) ?? null,
    set: (id: string, value: string) => { values.set(id, value); return true },
    remove: (id: string) => { values.delete(id); return true } }
  if (kind === 'score') {
    const scores = new BrowserScoreRepository(storage)
    for (const content of contents) if (!scores.mergeCloudScores(asTrackId(key), JSON.parse(content))) throw new Error('Could not merge cloud scores.')
    return JSON.stringify(scores.forTrack(asTrackId(key)))
  }
  const ghosts = new BrowserGhostRepository(storage)
  for (const content of contents) if (!ghosts.mergeCloudRun(key, JSON.parse(content))) throw new Error('Could not merge cloud ghost.')
  return JSON.stringify(ghosts.cloudRuns()[key])
}
