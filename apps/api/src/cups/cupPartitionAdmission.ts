import { requireCupStart } from './cupAttemptLimits.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { readProgress } from '../progression/repository.js'
import { registerCupOwner } from './cupOwnerInventory.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createRaceProofSession, physicsVersion } from '../verification/replayVerification.js'
import { createCupAttempt, cupRoundAuthorization, requireSameAttemptTuning } from './cupAttempt.js'
import type { PlayerTuning } from '../verification/replayContract.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import { issueOrderedCupSession, newOrderedCupAttempt, bindOrderedCupProof, finishedAttemptIncludes, cupStartsUsed, type OrderedAttemptRef, type OrderedCupAttempt } from './cupOrderedAttempt.js'
import { canonicalProof, cupProofJobId, newCupProofAdmission, requireSameIntent, cupProofReservation } from './cupProofAdmissionStore.js'
import { cupProofWriterToken, matchingCupProofWriter } from './cupProofGate.js'
import { reserveCupProofWriter, reapUnstartedCupWriters } from '../../../../src/domain/race/cupLifecycle.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { finalCupProjectionId } from './cupRoundProjectionIdentity.js'
import { restartCupAttemptRow } from './cupOrderedAttemptStore.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { commitParticipant, cupConflict, observeParticipant, participantWrite, partitionSelection, readPartitionProof, requireOpenGate, PARTITION_RETRIES, type ParticipantContext } from './cupPartitionParticipant.js'

async function requireParticipantAccount(config: ApiConfig, ref: OrderedAttemptRef) {
  await requireAccountNotDeleting(config, ref.userId)
  if (await cosmosPublicContentSafety(config).suspended(creatorSafetyKey(ref.userId)))
    throw new HttpError(HTTP_STATUS.forbidden, 'Public publishing is suspended.')
  if (!(await readProgress(config, ref.userId))?._etag) cupConflict('Initialize your inventory first.')
}

/** A pre-upgrade Cup may already have entrants but no gate pin. Read one
 * existing attempt under the same gate fence before choosing the first build. */
async function entrantVersion(context: ParticipantContext) {
  const { gate, participant, repository } = context
  const pinned = participant?.row.attempt.physicsVersion ?? gate.document.physicsVersion
  if (pinned) return physicsVersion(pinned)
  const [existing] = await repository.query<unknown>({
    query: 'SELECT TOP 1 VALUE c.row.attempt.physicsVersion FROM c WHERE c.kind = @kind',
    parameters: [{ name: '@kind', value: 'official-cup-attempt' }],
  }, { sessionToken: gate.sessionToken })
  if (existing !== undefined && !isDigest(existing)) throw new Error('Invalid existing Cup verifier.')
  return physicsVersion(existing)
}

function pinFirstBuild(context: ParticipantContext, version: string): ParticipantContext {
  const { gate } = context
  if (gate.document.physicsVersion) return context
  return { ...context, gate: { ...gate, document: { ...gate.document, physicsVersion: version } } }
}

async function freshAttempt(config: ApiConfig, ref: OrderedAttemptRef, context: ParticipantContext, clock: () => number,
  { version, playerTuning }: { version: string; playerTuning: PlayerTuning | undefined }) {
  const configuration = await partitionSelection(context.repository, context.gate)
  if (!isVerifiedCup(configuration.snapshot)) cupConflict('Verified Cup selection unavailable.')
  const courses = await Promise.all(configuration.snapshot.trackIds.map(async trackId => {
    const course = await readRemoteCupCourse(config, trackId)
    if (!course) throw new Error('Official Cup course missing.')
    return course
  }))
  return newOrderedCupAttempt(createCupAttempt({ userId: ref.userId, configuration, courses,
    physicsVersion: version, now: clock(), playerTuning }))
}

function cannotIssueRound(current: OrderedCupAttempt): boolean {
  return Boolean(current.retired || current.abandoning || current.pendingJobId || current.receipts.length === current.attempt.rounds.length)
}

/** Internal until Phase 3 inventory/deletion integration. Gate and attempt CAS
 * serialize session issuance with closure, proof admission and restarts. */
export async function issuePartitionedCupRound(config: ApiConfig, ref: OrderedAttemptRef, clock = Date.now, replaceSessionId?: string, playerTuning?: PlayerTuning) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const context = await observeParticipant(config, ref)
    await requireParticipantAccount(config, ref)
    requireOpenGate(context.gate, clock())
    const current = context.participant?.row
    if (current) requireSameAttemptTuning(current.attempt, playerTuning)
    if (current && cannotIssueRound(current)) return current
    const version = await entrantVersion(context)
    const row = current ?? await freshAttempt(config, ref, context, clock, { version, playerTuning })
    if (!current) await registerCupOwner(config, ref)
    const now = clock()
    const authorization = cupRoundAuthorization(row.attempt, { userId: ref.userId, roundIndex: row.receipts.length,
      activeWeek: ref.week, activeRevision: context.gate.document.revision, physicsVersion: version, now })
    const session = await createRaceProofSession(ref.userId, authorization.trackId, authorization.revision,
      { ...authorization.race, cupPhysicsVersion: version }, now)
    const next = issueOrderedCupSession(row, session, now, replaceSessionId)
    requireOpenGate(context.gate, clock())
    if (current === next) return next
    if (await commitParticipant(pinFirstBuild(context, version), context.gate.document.state, [participantWrite(next, context.participant?.etag)])) return next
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
  requireCupStart(cupStartsUsed(row))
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

export async function restartPartitionedCup(config: ApiConfig, ref: OrderedAttemptRef, expectedId: string, clock = Date.now, playerTuning?: PlayerTuning) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const context = await observeParticipant(config, ref)
    const current = context.participant?.row
    if (current && !current.retired && finishedAttemptIncludes(current, expectedId)) {
      requireSameAttemptTuning(current.attempt, playerTuning)
      return current
    }
    await requireParticipantAccount(config, ref)
    requireOpenGate(context.gate, clock())
    const row = await requireRestartReady(context, ref)
    if (row.attempt.id !== expectedId) return cupConflict('Cup attempt changed.')
    const version = await physicsVersion(row.attempt.physicsVersion)
    const next = restartCupAttemptRow(row, await freshAttempt(config, ref, context, clock, { version, playerTuning }), clock())
    const archive = { id: digest(JSON.stringify(['cup-completed-attempt', ref.week, ref.userId, expectedId])),
      kind: 'official-cup-completed-attempt', ttl: -1, userId: ref.userId, row }
    requireOpenGate(context.gate, clock())
    if (await commitParticipant(pinFirstBuild(context, version), context.gate.document.state, [participantWrite(next, context.participant?.etag),
      ...(row.abandoning ? [] : [{ kind: 'create' as const, document: archive }])])) return next
  }
  return cupConflict('Cup restart changed. Retry.')
}
