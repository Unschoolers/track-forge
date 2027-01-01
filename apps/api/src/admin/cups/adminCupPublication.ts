import { checkPublishedPrize } from '../../cups/publishedSkin.js'
import { cupAllowsTuning, isVerifiedCup } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupDriftUsesCustomConditions, LINEUP_CUP_SCORING, isScoredCup } from '../../../../../src/domain/race/mixedCup.js'
import { requireCupDriftConditionsRelease, requireCupLineupRelease, requireCupMixedRelease, requireCupTunedRelease, requireCupVerifiedRelease, requireCupRoundRulesRelease } from '../../cups/cupPublicationRelease.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { isWeeklyCupId, weeklyCup } from '../../../../../src/domain/race/cupLeaderboard.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import type { CupDraft } from './adminCupDrafts.js'
import { PUBLICATION_BOUNDARY_MS, publicationTarget, snapshotFromDraft } from './adminCupPublicationPreview.js'
import { readDraftCertification, type CertificationTarget } from './adminCupCertification.js'
import { readRemoteCupCourse, storeDraftCupCourses } from '../../cups/weeklyCupCourseStore.js'
import { createFutureCupManifest, readCupManifest, replaceOpenCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { checkDedicatedCupStorage } from '../../cups/cupStorageReadiness.js'
import { FIRST_PARTITIONED_CUP_WEEK, usesCupPartition, requireLegacyCupCompetition } from '../../cups/cupStorageLocation.js'
import { requireNaturalPublicationWindow } from '../../cups/cupPartitionCalendar.js'
import { withCupScheduleLock } from '../../cups/cupScheduleLock.js'
import { initializePartitionedCupSchedule } from '../../cups/cupPartitionSchedule.js'
import { isDigest } from '../../tracks/trackBackup.js'
import { HttpError } from '../../http/http.js'

function expectedRevision(value: unknown): string | null {
  if (value === null || isDigest(value)) return value
  throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the current target revision.')
}

async function assertTarget(config: ApiConfig, snapshot: ReturnType<typeof snapshotFromDraft>, expected: string | null, now: number) {
  const target = await publicationTarget(config, snapshot, now)
  if (target.status !== 'future' && target.status !== 'replaceable')
    throw new HttpError(HTTP_STATUS.conflict, 'Cup is locked, completed, legacy-active or too close to rollover.')
  if ((target.expectedRevision ?? null) !== expected)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup changed. Refresh publication readiness.')
}

async function assertStoredCourses(config: ApiConfig, ids: readonly string[], digests: readonly string[]) {
  for (const [index, id] of ids.entries()) {
    const stored = await readRemoteCupCourse(config, id)
    if (!stored) throw new Error('Stored Cup course missing after publication write.')
    if (stored.contentDigest !== digests[index])
      throw new HttpError(HTTP_STATUS.conflict, 'Stored Cup course differs from certified content. Refresh certification.')
  }
}

async function requireDraftCertification(config: ApiConfig, draft: CupDraft, target?: CertificationTarget) {
  const certification = await readDraftCertification(config, draft, target)
  if (!certification.complete)
    throw new HttpError(HTTP_STATUS.conflict, 'Server-certify every round of this exact draft first.')
  return certification
}

async function certifyDraftCourses(config: ApiConfig, draft: CupDraft, ids: readonly string[]) {
  await checkPublishedPrize(draft.definition.extraReward)
  const certification = await requireDraftCertification(config, draft)
  await storeDraftCupCourses(config, draft)
  await assertStoredCourses(config, ids, certification.courseDigests)
  return certification.courseDigests.map(contentDigest => ({ contentDigest }))
}

function scoredRelease(snapshot: ReturnType<typeof snapshotFromDraft>) {
  if (cupDriftUsesCustomConditions(snapshot.calibration, snapshot.roundSettings)) return requireCupDriftConditionsRelease
  return snapshot.scoring === LINEUP_CUP_SCORING ? requireCupLineupRelease : requireCupMixedRelease
}

/** Certified dedicated publication. The selected manifest and gate commit together. */
export async function publishCertifiedPartitionedDraft(config: ApiConfig, draft: CupDraft, body: Record<string, unknown>, clock = Date.now) {
  const snapshot = snapshotFromDraft(draft)
  if (!isVerifiedCup(snapshot)) throw new HttpError(HTTP_STATUS.conflict, 'Only certified verified Cups may use dedicated storage.')
  const mixed = isScoredCup(snapshot.scoring)
  const requireScoredRelease = scoredRelease(snapshot)
  if (mixed) requireScoredRelease(body)
  else if (cupAllowsTuning(snapshot)) requireCupTunedRelease(body)
  else requireCupVerifiedRelease(body)
  const revision = cupSnapshotRevision(snapshot)
  if (expectedRevision(body.expectedRevision) !== null || body.confirmed !== draft.id || body.revision !== revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Confirm the exact future draft and configuration revision.')
  await requireNaturalPublicationWindow(config, snapshot.week, clock())
  const rounds = await certifyDraftCourses(config, draft, snapshot.trackIds)
  return withCupScheduleLock(config, { action: 'publish', week: snapshot.week }, async (beforeWrite, guard) => {
    const window = await requireNaturalPublicationWindow(config, snapshot.week, clock())
    if (snapshot.week !== (guard.tail ? guard.tail.week + 7 : FIRST_PARTITIONED_CUP_WEEK) ||
        (guard.tail && window.startsAt !== guard.tail.endsAt))
      throw new HttpError(HTTP_STATUS.conflict, 'The committed calendar boundary changed. Refresh publication readiness.')
    if (mixed) {
      requireScoredRelease(body)
      await requireDraftCertification(config, draft, { revision, rounds })
    } else if (cupAllowsTuning(snapshot)) requireCupTunedRelease(body)
    beforeWrite()
    const result = draft.definition.racerReward
      ? await initializePartitionedCupSchedule(config, snapshot, window, clock(), draft.definition.racerReward)
      : await initializePartitionedCupSchedule(config, snapshot, window, clock())
    guard.setTail({ week: snapshot.week, endsAt: window.endsAt })
    return result
  })
}

/** Internal operation. The owner route must enforce compatible release
 * cutover before exposing this mutation. The manifest is the only commit point. */
export async function publishCupDraft(config: ApiConfig, draft: CupDraft, body: Record<string, unknown>, clock = Date.now) {
  const snapshot = snapshotFromDraft(draft)
  if (usesCupPartition(snapshot.week)) {
    if (!await checkDedicatedCupStorage(config)) throw new HttpError(HTTP_STATUS.conflict, 'Dedicated Cup storage has an invalid partition key.')
    return publishCertifiedPartitionedDraft(config, draft, body, clock)
  }
  if (draft.definition.racerReward) throw new HttpError(HTTP_STATUS.conflict, 'Racer rewards require a verified Cup.')
  if (isVerifiedCup(snapshot)) throw new HttpError(HTTP_STATUS.conflict, 'Verified Cup publication is retired in legacy storage. Use a dedicated Cup.')
  if (snapshot.roundSettings) requireCupRoundRulesRelease(body)
  const revision = cupSnapshotRevision(snapshot)
  const expected = expectedRevision(body.expectedRevision)
  if (body.confirmed !== draft.id || body.revision !== revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Confirm the exact validated draft and configuration revision.')
  await assertTarget(config, snapshot, expected, clock())
  await certifyDraftCourses(config, draft, snapshot.trackIds)
  const now = clock()
  await assertTarget(config, snapshot, expected, now)
  return expected === null ? createFutureCupManifest(config, snapshot, now) :
    replaceOpenCupManifest(config, expected, snapshot, now)
}

/** Cancel a future override by committing the default schedule as a new
 * selected revision. Never delete history or reopen a locked Cup. */
export async function cancelScheduledCup(config: ApiConfig, body: Record<string, unknown>, clock = Date.now) {
  const { week, revision, confirmed } = body
  if (!isWeeklyCupId(week) || !isDigest(revision) || confirmed !== revision)
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact scheduled Cup revision.')
  requireLegacyCupCompetition(week)
  const now = clock()
  const previous = await readCupManifest(config, week)
  if (!previous || previous.revision !== revision || isVerifiedCup(previous.snapshot) || previous.admission !== 'open' ||
      previous.snapshot.startsAt <= now + PUBLICATION_BOUNDARY_MS)
    throw new HttpError(HTTP_STATUS.conflict, 'Only an unlocked future Cup can be cancelled.')
  return replaceOpenCupManifest(config, revision, weeklyCup(week), now)
}
