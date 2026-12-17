import type { ApiConfig } from '../infrastructure/config.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { readProgress } from '../progression/repository.js'
import { registerCupOwner } from './cupOwnerInventory.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createRaceProofSession, physicsVersion } from '../verification/replayVerification.js'
import { createCupAttempt, cupRoundAuthorization } from './cupAttempt.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import { issueOrderedCupSession, newOrderedCupAttempt, bindOrderedCupProof, finishedAttemptIncludes, consumeCupRestart, MAX_OFFICIAL_CUP_SESSIONS, type OrderedAttemptRef } from './cupOrderedAttempt.js'
import { canonicalProof, cupProofJobId, newCupProofAdmission, requireSameIntent, cupProofReservation } from './cupProofAdmissionStore.js'
import { cupProofWriterToken, matchingCupProofWriter } from './cupProofGate.js'
import { reserveCupProofWriter, reapUnstartedCupWriters } from '../../../../src/domain/race/cupLifecycle.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { finalCupProjectionId } from './cupRoundProjectionIdentity.js'
import { restartCupAttemptRow } from './cupOrderedAttemptStore.js'
import { digest } from '../tracks/trackBackup.js'
import { commitParticipant, cupConflict, observeParticipant, participantWrite, partitionSelection, readPartitionProof, requireOpenGate, PARTITION_RETRIES, type ParticipantContext } from './cupPartitionParticipant.js'

async function requireParticipantAccount(config: ApiConfig, ref: OrderedAttemptRef) {
  await requireAccountNotDeleting(config, ref.userId)
  if (await cosmosPublicContentSafety(config).suspended(creatorSafetyKey(ref.userId)))
    throw new HttpError(HTTP_STATUS.forbidden, 'Public publishing is suspended.')
  if (!(await readProgress(config, ref.userId))?._etag) cupConflict('Initialize your inventory first.')
}

async function freshAttempt(config: ApiConfig, ref: OrderedAttemptRef, context: ParticipantContext, clock: () => number) {
  const configuration = await partitionSelection(context.repository, context.gate)
  if (!isVerifiedCup(configuration.snapshot)) cupConflict('Verified Cup selection unavailable.')
  const courses = await Promise.all(configuration.snapshot.trackIds.map(async trackId => {
    const course = await readRemoteCupCourse(config, trackId)
    if (!course) throw new Error('Official Cup course missing.')
    return course
  }))
  return newOrderedCupAttempt(createCupAttempt({ userId: ref.userId, configuration, courses,
    physicsVersion: await physicsVersion(), now: clock() }))
}

/** Internal until Phase 3 inventory/deletion integration. Gate and attempt CAS
 * serialize session issuance with closure, proof admission and restarts. */
export async function issuePartitionedCupRound(config: ApiConfig, ref: OrderedAttemptRef, clock = Date.now, replaceSessionId?: string) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const context = await observeParticipant(config, ref)
    await requireParticipantAccount(config, ref)
    requireOpenGate(context.gate, clock())
    const current = context.participant?.row
    if (!current) await registerCupOwner(config, ref)
    const row = current ?? await freshAttempt(config, ref, context, clock)
    if (row.retired || row.abandoning || row.pendingJobId || row.receipts.length === row.attempt.rounds.length) return row
    const now = clock()
    const version = await physicsVersion()
    const authorization = cupRoundAuthorization(row.attempt, { userId: ref.userId, roundIndex: row.receipts.length,
      activeWeek: ref.week, activeRevision: context.gate.document.revision, physicsVersion: version, now })
    const session = await createRaceProofSession(ref.userId, authorization.trackId, authorization.revision, authorization.race, now)
    const next = issueOrderedCupSession(row, session, now, replaceSessionId)
    requireOpenGate(context.gate, clock())
    if (current === next) return next
    if (await commitParticipant(context, context.gate.document.state, [participantWrite(next, context.participant?.etag)])) return next
  }
  return cupConflict('Cup attempt changed. Retry.')
}

interface Submission extends OrderedAttemptRef { readonly sessionId: string; readonly raw: string }

async function existingProof(context: ParticipantContext, input: Submission) {
  const stored = await readPartitionProof(context.repository, input, cupProofJobId(input.userId, input.sessionId), context.gate.sessionToken)
  if (!stored) return
  const row = context.participant?.row
  if (!row || (stored.job.session.setup.cup?.attemptId !== row.attempt.id &&
      !(stored.job.resolution && finishedAttemptIncludes(row, stored.job.session.setup.cup?.attemptId))))
    return cupConflict('Cup proof belongs to another attempt.')
  const { job } = stored
  requireSameIntent(job, { attempt: row.attempt, session: job.session, raw: input.raw, receivedAt: job.receivedAt }, canonicalProof(job.session, input.raw))
  if (!job.resolution && !matchingCupProofWriter(context.gate.document.state, job)) throw new Error('Cup proof is missing its atomic admission.')
  return job
}

/** A tape, bound participant and exact admitted reservation become visible
 * together. Retry with the same session and bytes after an ambiguous response. */
export async function admitPartitionedCupProof(config: ApiConfig, input: Submission, clock = Date.now) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const context = await observeParticipant(config, input)
    const saved = await existingProof(context, input)
    if (saved) return saved
    await requireParticipantAccount(config, input)
    const now = clock()
    requireOpenGate(context.gate, now)
    const row = context.participant?.row
    if (!row?.session || row.session.sessionId !== input.sessionId) return cupConflict('Cup round session changed.')
    const job = newCupProofAdmission({ attempt: row.attempt, session: row.session, raw: input.raw, receivedAt: now })
    const { revision, effectiveWindow, state } = context.gate.document
    const next = reserveCupProofWriter(reapUnstartedCupWriters(state, now), cupProofWriterToken(job),
      cupProofReservation(job), { week: input.week, revision, endsAt: effectiveWindow.endsAt }, now)
    if (!next) return cupConflict('Cup admission is closed or busy.')
    const bound = bindOrderedCupProof(row, job)
    requireOpenGate(context.gate, clock())
    if (await commitParticipant(context, next, [participantWrite(bound, context.participant?.etag), { kind: 'create', document: job }])) return job
  }
  return cupConflict('Cup proof admission changed. Retry.')
}

async function requireRestartReady(context: ParticipantContext, ref: OrderedAttemptRef) {
  const row = context.participant?.row
  if (!row || row.retired) return cupConflict('Cup attempt is unavailable.')
  if (row.issuedCount + row.attempt.rounds.length > MAX_OFFICIAL_CUP_SESSIONS)
    throw new HttpError(HTTP_STATUS.tooManyRequests, 'Weekly Cup session quota reached.')
  if (context.gate.document.state.writers.some(writer => writer.proof?.userId === ref.userId))
    return cupConflict('Recover pending Cup proofs before restarting.')
  if (!row.abandoning) {
    const last = row.receipts.at(-1)
    if (!last || row.pendingJobId || row.session || row.receipts.length !== row.attempt.rounds.length)
      return cupConflict('Complete the current Cup attempt before restarting.')
    const final = (await readPartitionProof(context.repository, ref, last.jobId, context.gate.sessionToken))?.job
    if (final?.resolution?.kind !== 'projected' || final.resolution.projectionId !== finalCupProjectionId(row))
      return cupConflict('Finish publishing the current Cup result before restarting.')
  }
  return row
}

export async function restartPartitionedCup(config: ApiConfig, ref: OrderedAttemptRef, expectedId: string, clock = Date.now) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const context = await observeParticipant(config, ref)
    const current = context.participant?.row
    if (current && !current.retired && finishedAttemptIncludes(current, expectedId)) return current
    await requireParticipantAccount(config, ref)
    requireOpenGate(context.gate, clock())
    const row = await requireRestartReady(context, ref)
    if (row.attempt.id !== expectedId) return cupConflict('Cup attempt changed.')
    consumeCupRestart(row)
    const next = restartCupAttemptRow(row, await freshAttempt(config, ref, context, clock), clock())
    const archive = { id: digest(JSON.stringify(['cup-completed-attempt', ref.week, ref.userId, expectedId])),
      kind: 'official-cup-completed-attempt', ttl: -1, userId: ref.userId, row }
    requireOpenGate(context.gate, clock())
    if (await commitParticipant(context, context.gate.document.state, [participantWrite(next, context.participant?.etag),
      ...(row.abandoning ? [] : [{ kind: 'create' as const, document: archive }])])) return next
  }
  return cupConflict('Cup restart changed. Retry.')
}
