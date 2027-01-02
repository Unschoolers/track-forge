import { validWeeklyCupLineup } from '../../../../../src/domain/race/cupRoundSettings.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { isWeeklyCupId, weeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { CUP_SNAPSHOT_VERSION, decodeCupSnapshot, isVerifiedCup, type CupSnapshot } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { podiumOutfit } from '../../../../../src/domain/progression/outfits.js'
import { cupDraftRevision, requireCupLapLimit, type CupDraft } from './adminCupDrafts.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import { HttpError } from '../../http/http.js'
import { requireNaturalPublicationWindow } from '../../cups/cupPartitionCalendar.js'
import { usesCupPartition } from '../../cups/cupStorageLocation.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { prepareDraftCupCourses } from '../../cups/weeklyCupCourseStore.js'
import { digest } from '../../tracks/trackBackup.js'

export function snapshotFromDraft(draft: CupDraft): CupSnapshot {
  const { definition, tracks } = draft
  if (!definition || !Array.isArray(tracks) || !validWeeklyCupLineup(definition.trackIds, definition.roundSettings) ||
      tracks.length !== definition.trackIds.length ||
      tracks.some((track, index) => !track || typeof track.content !== 'string' ||
        track.revision !== digest(track.content) || definition.trackIds[index] !== `official-event-${track.revision}`) ||
      cupDraftRevision(definition, tracks) !== draft.id) throw new HttpError(HTTP_STATUS.conflict, 'Frozen draft content changed.')
  requireCupLapLimit(definition.roundSettings)
  const startsAt = Date.parse(`${definition.date}T00:00:00Z`)
  const week = startsAt / 86400000
  if (!isWeeklyCupId(week) || new Date(startsAt).toISOString().slice(0, 10) !== definition.date ||
      definition.kind !== 'special') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid draft schedule.')
  const snapshot = decodeCupSnapshot({ week, startsAt, endsAt: startsAt + 7 * 86400000,
    car: definition.car, special: definition.id, title: definition.title, trackIds: definition.trackIds,
    roundSettings: definition.roundSettings, scoring: definition.scoring, timing: definition.timing, calibration: definition.calibration,
    extraReward: definition.extraReward, reward: `${definition.car}:world-cup-racer`, podiumReward: podiumOutfit(definition.car) })
  if (!snapshot) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid frozen Cup definition.')
  return snapshot
}

/** Reconstruct the original immutable definition with only its original title and date.
 * The digest proves the ordered courses, car, event identity, rules and rewards
 * were unchanged. Never accept a certificate identity supplied by the client. */
export const MAX_DRAFT_CERTIFICATION_SOURCES = 16
export function draftCertificationSources(draft: CupDraft) {
  snapshotFromDraft(draft)
  const sources = draft.certificationSources ?? []
  if (!Array.isArray(sources) || sources.length > MAX_DRAFT_CERTIFICATION_SOURCES)
    throw new Error('Invalid draft certification sources.')
  return sources.map(source => {
    if (!source || typeof source.title !== 'string' || typeof source.date !== 'string' || typeof source.draftId !== 'string')
      throw new Error('Invalid draft certification source.')
    const definition = { ...draft.definition, title: source.title, date: source.date }
    const original = { ...draft, definition, id: source.draftId }
    const snapshot = snapshotFromDraft(original)
    return { draftId: original.id, revision: cupSnapshotRevision(snapshot) }
  })
}

// Allow time for conditional writes and in-flight requests at rollover.
export const PUBLICATION_BOUNDARY_MS = 5 * 60_000

export async function publicationTarget(config: ApiConfig, snapshot: CupSnapshot, now: number) {
  if (usesCupPartition(snapshot.week)) return dedicatedPublicationTarget(config, snapshot, now)
  if (snapshot.endsAt <= now) return { status: 'completed' as const }
  const manifest = await readCupManifest(config, snapshot.week)
  if (!manifest) return { status: snapshot.week > weeklyCupId(now) && snapshot.startsAt > now + PUBLICATION_BOUNDARY_MS ?
    'future' as const : 'legacy-active' as const }
  const immutable = isVerifiedCup(manifest.snapshot) || (isVerifiedCup(snapshot) && snapshot.startsAt <= now)
  const replaceable = !immutable && manifest.admission === 'open' && manifest.snapshot.endsAt > now + PUBLICATION_BOUNDARY_MS
  return { status: replaceable ? 'replaceable' as const : 'locked' as const, expectedRevision: manifest.revision }
}

async function dedicatedPublicationTarget(config: ApiConfig, snapshot: CupSnapshot, now: number) {
  if (!isVerifiedCup(snapshot)) return { status: 'locked' as const }
  const manifest = await readCupManifest(config, snapshot.week)
  if (manifest) return { status: 'locked' as const, expectedRevision: manifest.revision }
  try {
    const effectiveWindow = await requireNaturalPublicationWindow(config, snapshot.week, now)
    return { status: 'future' as const, effectiveWindow }
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== HTTP_STATUS.conflict) throw error
    return { status: 'locked' as const, reason: error.message }
  }
}

/** A preview is deliberately not a publication capability or test receipt. */
export async function previewCupPublication(config: ApiConfig, draft: CupDraft, now: number) {
  const snapshot = snapshotFromDraft(draft)
  const target = await publicationTarget(config, snapshot, now)
  const courses = await prepareDraftCupCourses(draft)
  return { draftId: draft.id, ...(draft.definition.racerReward ? { racerReward: draft.definition.racerReward } : {}), configuration: { schemaVersion: CUP_SNAPSHOT_VERSION, source: 'published' as const,
    revision: cupSnapshotRevision(snapshot), snapshot,
    ...('effectiveWindow' in target && target.effectiveWindow ? { effectiveWindow: target.effectiveWindow, calendarAdjusted: true as const } : {}) }, target,
    rounds: courses.map(({ trackId, contentDigest }) => ({ trackId, contentDigest })),
    practiceRequired: true as const, publicationAvailable: false as const }
}

/** Authorized practice download only; no public manifest or reward mutation. */
export async function privatePracticeCourse(draft: CupDraft, revision: unknown, index: unknown) {
  const snapshot = snapshotFromDraft(draft)
  if (revision !== cupSnapshotRevision(snapshot)) throw new HttpError(HTTP_STATUS.conflict, 'Cup practice revision changed.')
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= snapshot.trackIds.length)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup round.')
  const course = (await prepareDraftCupCourses(draft))[index]
  if (!course) throw new Error('Missing private Cup course.')
  return course
}
