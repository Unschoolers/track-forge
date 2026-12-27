import type { OperationInput } from '@azure/cosmos'
import { readProgress } from '../progression/repository.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createRaceProofSession, physicsVersion } from '../verification/replayVerification.js'
import { createCupAttempt, cupRoundAuthorization, requireSameAttemptTuning } from './cupAttempt.js'
import type { PlayerTuning } from '../verification/replayContract.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { readCupProofAdmission, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import { requireLegacyCupCompetition } from './cupStorageLocation.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { issueOrderedCupSession, newOrderedCupAttempt, type OrderedAttemptRef } from './cupOrderedAttempt.js'
import { changeOrderedCupAttempt, commitOrderedCupOutcome, readOrderedCupAttempt, restartCompletedCupAttempt, submitOrderedCupProof } from './cupOrderedAttemptStore.js'
import { abandonOfficialCupAttempt, retireOfficialCupAttempt } from './cupOrderedAttemptRetirement.js'
import { projectCompletedVerifiedAttempt } from './cupVerifiedScoreProjection.js'
import { admitStagedCupProof, cancelClosedStagedCupProof } from './cupProofGate.js'
import { createCupVerifiedProofProcessor, type CupVerifiedProofProcessor } from './cupVerifiedProofProcessor.js'

async function activeSelection(config: ApiConfig, week: number, now: number) {
  requireLegacyCupCompetition(week)
  const manifest = await readCupManifest(config, week, 'current')
  if (!manifest || !isVerifiedCup(manifest.snapshot) || manifest.admission === 'closed' || await activeCupWeek(config, now) !== week)
    throw new HttpError(HTTP_STATUS.conflict, 'Official Cup is not active.')
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    revision: manifest.revision, snapshot: manifest.snapshot })
  const window = selection.effectiveWindow ?? selection.snapshot
  if (now < window.startsAt || now >= window.endsAt) throw new HttpError(HTTP_STATUS.conflict, 'Official Cup is not active.')
  return selection
}

/** Internal issuance; never accept a client-created attempt, seed, setup or
 * round index. One slot per owner/week, including an unresolved older Cup. */
export async function issueOfficialCupRound(config: ApiConfig, ref: OrderedAttemptRef, clock = Date.now, replaceSessionId?: string, playerTuning?: PlayerTuning) {
  const progress = await readProgress(config, ref.userId)
  if (!progress?._etag) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.')
  const createFence: OperationInput = { operationType: 'Patch', id: 'progress', ifMatch: progress._etag,
    resourceBody: { condition: `FROM c WHERE c._etag = ${JSON.stringify(progress._etag)}`,
      operations: [{ op: 'set', path: '/revision', value: progress.revision }] } }
  return changeOrderedCupAttempt(config, ref, async current => {
    await requireAccountNotDeleting(config, ref.userId)
    const selection = await activeSelection(config, ref.week, clock())
    const version = await physicsVersion(current?.attempt.physicsVersion)
    if (current) requireSameAttemptTuning(current.attempt, playerTuning)
    const row = current ?? await createAttempt(config, ref, selection, clock(), { version, playerTuning })
    if (row.retired || row.abandoning || row.pendingJobId || row.receipts.length === row.attempt.rounds.length) return row
    const now = clock()
    const authorization = cupRoundAuthorization(row.attempt, { userId: ref.userId, roundIndex: row.receipts.length,
      activeWeek: ref.week, activeRevision: selection.revision, physicsVersion: version, now })
    if (now >= (selection.effectiveWindow ?? selection.snapshot).endsAt)
      throw new HttpError(HTTP_STATUS.conflict, 'Official Cup has ended.')
    const session = await createRaceProofSession(ref.userId, authorization.trackId, authorization.revision,
      { ...authorization.race, cupPhysicsVersion: version }, now)
    return issueOrderedCupSession(row, session, now, replaceSessionId)
  }, createFence)
}

async function createAttempt(config: ApiConfig, ref: OrderedAttemptRef,
  selection: Awaited<ReturnType<typeof activeSelection>>, now: number,
  { version, playerTuning }: { version: string; playerTuning: PlayerTuning | undefined }) {
  const courses = await Promise.all(selection.snapshot.trackIds.map(async trackId => {
    const course = await readRemoteCupCourse(config, trackId)
    if (!course) throw new Error('Official Cup course missing.')
    return course
  }))
  return newOrderedCupAttempt(createCupAttempt({ userId: ref.userId, configuration: selection, courses, physicsVersion: version, now, playerTuning }))
}


/** Resume the durable attempt, not a client-supplied proof descriptor. A
 * staged but unadmitted tape still has to pass the admission cutoff. */
export async function resumeOfficialCupRound(config: ApiConfig, ref: OrderedAttemptRef,
  processor: Pick<CupVerifiedProofProcessor, 'process'> = createCupVerifiedProofProcessor(config), clock = Date.now) {
  await requireAccountNotDeleting(config, ref.userId)
  const stored = await readOrderedCupAttempt(config, ref)
  const row = stored?.row
  if (row?.retired) return retireOfficialCupAttempt(config, ref)
  if (row?.abandoning) return abandonOfficialCupAttempt(config, ref, row.attempt.id)
  if (!row?.pendingJobId) {
    if (row) await projectCompletedVerifiedAttempt(config, row)
    return row
  }
  const jobRef = { userId: ref.userId, jobId: row.pendingJobId }
  const cancelled = await cancelClosedStagedCupProof(config, jobRef)
  if (!cancelled) await admitStagedCupProof(config, jobRef, clock)
  const job = cancelled ?? await processor.process(jobRef)
  if (job.resolution || job.verification?.kind === 'verified') {
    const updated = await commitOrderedCupOutcome(config, jobRef)
    if (updated.retired) return retireOfficialCupAttempt(config, ref)
    if (updated.abandoning) return abandonOfficialCupAttempt(config, ref, updated.attempt.id)
    await projectCompletedVerifiedAttempt(config, updated)
    return updated
  }
  return (await readOrderedCupAttempt(config, ref))?.row
}


/** Explicit restart of a completed generation, never a client-created attempt. */
export async function restartOfficialCup(config: ApiConfig, ref: OrderedAttemptRef, expectedId: string, clock = Date.now, playerTuning?: PlayerTuning) {
  const row = await restartCompletedCupAttempt(config, ref, expectedId, async pinned => {
    const selection = await activeSelection(config, ref.week, clock())
    const version = await physicsVersion(pinned)
    return createAttempt(config, ref, selection, clock(), { version, playerTuning })
  }, clock)
  requireSameAttemptTuning(row.attempt, playerTuning)
  return row
}


/** Process the exact newly admitted job, never a different round inferred
 * from a retrying client's current attempt. An accepted job survives a 503. */
export async function submitOfficialCupRound(config: ApiConfig,
  input: Parameters<typeof submitOrderedCupProof>[1],
  processor: Pick<CupVerifiedProofProcessor, 'process'> = createCupVerifiedProofProcessor(config),
  clock = Date.now): Promise<CupProofAdmissionJob> {
  const admitted = await submitOrderedCupProof(config, input, clock)
  const ref = { userId: admitted.userId, jobId: admitted.id }
  const job = admitted.resolution ? admitted : await processor.process(ref)
  if (job.resolution || job.verification?.kind === 'verified') {
    const updated = await commitOrderedCupOutcome(config, ref)
    if (updated.retired) await retireOfficialCupAttempt(config, input)
    else if (updated.abandoning) await abandonOfficialCupAttempt(config, input, updated.attempt.id)
    else if (updated.attempt.id === job.session.setup.cup?.attemptId)
      await projectCompletedVerifiedAttempt(config, updated)
  }
  const saved = await readCupProofAdmission(config, ref)
  if (!saved) throw new Error('Submitted Cup proof disappeared.')
  return saved
}
