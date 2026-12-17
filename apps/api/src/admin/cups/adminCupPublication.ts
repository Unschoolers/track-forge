import { isVerifiedCup } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { requireCupVerifiedRelease, requireCupRoundRulesRelease } from '../../cups/cupPublicationRelease.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { weeklyCup } from '../../../../../src/domain/race/cupLeaderboard.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import type { CupDraft } from './adminCupDrafts.js'
import { snapshotFromDraft } from './adminCupPublicationPreview.js'
import { readDraftCertification } from './adminCupCertification.js'
import { readRemoteCupCourse, storeDraftCupCourses } from '../../cups/weeklyCupCourseStore.js'
import { createFutureCupManifest, publishCertifiedVerifiedManifest, readCupManifest, replaceOpenCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { isDigest } from '../../tracks/trackBackup.js'
import { HttpError } from '../../http/http.js'

// Do not initialize an absent week at the rollover boundary, or edit a week
// during settlement. Allow time for conditional writes and in-flight requests.
const PUBLICATION_BOUNDARY_MS = 5 * 60_000

function expectedRevision(value: unknown): string | null {
  if (value === null || isDigest(value)) return value
  throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the current target revision.')
}

async function assertTarget(config: ApiConfig, week: number, expected: string | null, now: number) {
  const previous = await readCupManifest(config, week)
  const snapshot = previous?.snapshot ?? weeklyCup(week)
  if ((previous?.revision ?? null) !== expected)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup changed. Refresh publication readiness.')
  if (previous ? previous.admission !== 'open' || snapshot.endsAt <= now + PUBLICATION_BOUNDARY_MS :
      snapshot.startsAt <= now + PUBLICATION_BOUNDARY_MS)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup is locked, completed, legacy-active or too close to rollover.')
}

async function assertStoredCourses(config: ApiConfig, ids: readonly string[], digests: readonly string[]) {
  for (const [index, id] of ids.entries()) {
    const stored = await readRemoteCupCourse(config, id)
    if (!stored) throw new Error('Stored Cup course missing after publication write.')
    if (stored.contentDigest !== digests[index])
      throw new HttpError(HTTP_STATUS.conflict, 'Stored Cup course differs from certified content. Refresh certification.')
  }
}

/** Internal operation. The owner route must enforce compatible release
 * cutover before exposing this mutation. The manifest is the only commit point. */
export async function publishCupDraft(config: ApiConfig, draft: CupDraft, body: Record<string, unknown>, clock = Date.now) {
  const snapshot = snapshotFromDraft(draft)
  if (isVerifiedCup(snapshot)) requireCupVerifiedRelease(body)
  else if (snapshot.roundSettings) requireCupRoundRulesRelease(body)
  const revision = cupSnapshotRevision(snapshot)
  const expected = expectedRevision(body.expectedRevision)
  if (body.confirmed !== draft.id || body.revision !== revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Confirm the exact validated draft and configuration revision.')
  await assertTarget(config, snapshot.week, expected, clock())
  const certification = await readDraftCertification(config, draft)
  if (!certification.complete)
    throw new HttpError(HTTP_STATUS.conflict, 'Server-certify every round of this exact draft first.')
  await storeDraftCupCourses(config, draft)
  await assertStoredCourses(config, snapshot.trackIds, certification.courseDigests)
  const now = clock()
  await assertTarget(config, snapshot.week, expected, now)
  if (isVerifiedCup(snapshot)) return publishCertifiedVerifiedManifest(config, snapshot, expected, now, body)
  return expected === null ? createFutureCupManifest(config, snapshot, now) :
    replaceOpenCupManifest(config, expected, snapshot, now)
}

/** Cancel a future override by committing the default schedule as a new
 * selected revision. Never delete history or reopen a locked Cup. */
export async function cancelScheduledCup(config: ApiConfig, body: Record<string, unknown>, clock = Date.now) {
  const { week, revision, confirmed } = body
  if (typeof week !== 'number' || !isDigest(revision) || confirmed !== revision)
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact scheduled Cup revision.')
  const now = clock()
  const previous = await readCupManifest(config, week)
  if (!previous || previous.revision !== revision || previous.admission !== 'open' ||
      previous.snapshot.startsAt <= now + PUBLICATION_BOUNDARY_MS)
    throw new HttpError(HTTP_STATUS.conflict, 'Only an unlocked future Cup can be cancelled.')
  return replaceOpenCupManifest(config, revision, weeklyCup(week), now)
}
