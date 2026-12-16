import type { ApiConfig } from '../infrastructure/config.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createRaceProofSession, physicsVersion } from '../verification/replayVerification.js'
import { createCupAttempt, cupRoundAuthorization } from './cupAttempt.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { issueOrderedCupSession, newOrderedCupAttempt, type OrderedAttemptRef } from './cupOrderedAttempt.js'
import { changeOrderedCupAttempt } from './cupOrderedAttemptStore.js'

async function activeSelection(config: ApiConfig, week: number, now: number) {
  const manifest = await readCupManifest(config, week, 'Strong')
  if (!manifest || manifest.admission === 'closed' || await activeCupWeek(config, now) !== week)
    throw new HttpError(HTTP_STATUS.conflict, 'Official Cup is not active.')
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    revision: manifest.revision, snapshot: manifest.snapshot })
  const window = selection.effectiveWindow ?? selection.snapshot
  if (now < window.startsAt || now >= window.endsAt) throw new HttpError(HTTP_STATUS.conflict, 'Official Cup is not active.')
  return selection
}

/** Internal issuance; never accept a client-created attempt, seed, setup or
 * round index. One slot per owner/week, including an unresolved older Cup. */
export async function issueOfficialCupRound(config: ApiConfig, ref: OrderedAttemptRef, clock = Date.now) {
  return changeOrderedCupAttempt(config, ref, async current => {
    await requireAccountNotDeleting(config, ref.userId)
    const selection = await activeSelection(config, ref.week, clock())
    const version = await physicsVersion()
    const row = current ?? await createAttempt(config, ref, selection, version, clock())
    const now = clock()
    const authorization = cupRoundAuthorization(row.attempt, { userId: ref.userId, roundIndex: row.receipts.length,
      activeWeek: ref.week, activeRevision: selection.revision, physicsVersion: version, now })
    if (now >= (selection.effectiveWindow ?? selection.snapshot).endsAt)
      throw new HttpError(HTTP_STATUS.conflict, 'Official Cup has ended.')
    const session = await createRaceProofSession(ref.userId, authorization.trackId, authorization.revision, authorization.race, now)
    return issueOrderedCupSession(row, session, now)
  })
}

async function createAttempt(config: ApiConfig, ref: OrderedAttemptRef,
  selection: Awaited<ReturnType<typeof activeSelection>>, version: string, now: number) {
  const courses = await Promise.all(selection.snapshot.trackIds.map(async trackId => {
    const course = await readRemoteCupCourse(config, trackId)
    if (!course) throw new Error('Official Cup course missing.')
    return course
  }))
  return newOrderedCupAttempt(createCupAttempt({ userId: ref.userId, configuration: selection, courses, physicsVersion: version, now }))
}
