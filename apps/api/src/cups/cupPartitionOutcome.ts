import type { ApiConfig } from '../infrastructure/config.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { resolveCupProofWriter } from '../../../../src/domain/race/cupLifecycle.js'
import { cupSeasonAcceptance } from './cupSeasonEntitlement.js'
import { applyOrderedCupOutcome, finishedAttemptIncludes, type OrderedCupAttempt, type OrderedCupReceipt, type OrderedAttemptRef } from './cupOrderedAttempt.js'
import { cupProofReservation, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { cupProofWriterToken, matchingCupProofWriter } from './cupProofGate.js'
import { finalCupProjectionId, cupRoundProjectionId } from './cupRoundProjectionIdentity.js'
import { scoreVerifiedAttempt, assertRoundIdentity, assertCupScoringManifest, sameCupRoundReceipt } from './cupVerifiedScore.js'
import { candidateRecord, bestAlreadyPublished, improvedCupBest, type VerifiedCupRecord } from './cupVerifiedScoreProjection.js'
import { validatedCupRoundGhost, type GhostRow } from './cupVerifiedRoundStore.js'
import { verifiedCupScoreAddress, nextRetirement, type StoredScore } from './cupVerifiedScoreRetirement.js'
import { observeAdmittedProof, proofChange, type PartitionProofRef } from './cupPartitionProof.js'
import { commitParticipant, cupConflict, observeParticipant, participantWrite, partitionSelection, readPartitionProof, PARTITION_RETRIES, type ParticipantContext } from './cupPartitionParticipant.js'
import { completedDriftFacts } from './cupDriftCompletion.js'
import { reopenDriftCompletion } from './cupOwnerInventory.js'
import { completionId, mergeDriftCompletionRounds, validCompletionIntent, type CompletionIntent } from './cupCompletionIntent.js'
import type { CupWrite } from './cupPartitionRepository.js'


async function completionWrite(config: ApiConfig, context: ParticipantContext, row: OrderedCupAttempt, receivedAt: number): Promise<CupWrite[]> {
  const ref = { userId: row.userId, week: row.attempt.week }
  const acceptance = await cupSeasonAcceptance(config, receivedAt)
  const driftRounds = await completedDriftFacts(config, row, receivedAt)
  if (driftRounds.length) await reopenDriftCompletion(config, ref)
  const intent: CompletionIntent = { id: completionId(ref), kind: 'cup-completion-intent', ttl: -1,
    ...ref, revision: row.attempt.revision, projectionId: finalCupProjectionId(row),
    ...acceptance, ...(driftRounds.length ? { driftRounds } : {}) }
  const saved = await context.repository.read<CompletionIntent>(intent.id, context.gate.sessionToken)
  if (!saved) return [{ kind: 'create', document: intent }]
  if (!validCompletionIntent(saved.document, ref, intent.revision))
    throw new Error('Cup completion intent identity conflicts.')
  const season = acceptance.forgeAcceptedAt !== undefined && saved.document.forgeAcceptedAt === undefined
  const merged = mergeDriftCompletionRounds(saved.document.driftRounds, driftRounds)
  if (!season && merged === saved.document.driftRounds) return []
  const document: CompletionIntent = { ...saved.document, ...(season ? acceptance : {}),
    ...(merged ? { driftRounds: merged } : {}) }
  return [{ kind: 'replace', document, etag: saved.etag }]
}

async function validateCompletedRounds(context: ParticipantContext, row: OrderedCupAttempt, final: CupProofAdmissionJob) {
  const selection = await partitionSelection(context.repository, context.gate)
  const { snapshot, revision } = selection
  assertCupScoringManifest(row, snapshot, revision)
  for (const [index, entry] of row.receipts.entries()) await validateCompletedRound(context, row, entry, index, final)
}

async function validateCompletedRound(context: ParticipantContext, row: OrderedCupAttempt, entry: OrderedCupReceipt, index: number, final: CupProofAdmissionJob) {
  const job = entry.jobId === final.id ? final :
    (await readPartitionProof(context.repository, { userId: row.userId, week: row.attempt.week }, entry.jobId, context.gate.sessionToken))?.job
  if (job?.verification?.kind !== 'verified' || !sameCupRoundReceipt(job.verification.receipt, entry.receipt))
    throw new Error('Ordered Cup receipt is missing or changed.')
  assertRoundIdentity(row, job, index)
  if (entry.jobId !== final.id && (job.resolution?.kind !== 'projected' || job.resolution.projectionId !== cupRoundProjectionId(row, job.id)))
    throw new Error('Intermediate Cup receipt was not durably projected.')
  const ghost = await context.repository.read<GhostRow>(entry.receipt.ghostId, context.gate.sessionToken)
  validatedCupRoundGhost(ghost?.document, job, entry.receipt)
}

async function bestWrites(config: ApiConfig, context: ParticipantContext, row: OrderedCupAttempt, final: CupProofAdmissionJob): Promise<CupWrite[]> {
  await validateCompletedRounds(context, row, final)
  const score = scoreVerifiedAttempt(row)
  const candidate = await candidateRecord(config, { userId: row.userId, jobId: final.id }, final.week, score)
  const existing = await context.repository.read<VerifiedCupRecord>(candidate.id, context.gate.sessionToken)
  if (!existing) return [{ kind: 'create', document: candidate }]
  if (bestAlreadyPublished(existing.document, candidate)) return []
  return [{ kind: 'replace', document: improvedCupBest(candidate, existing.document), etag: existing.etag }]
}

function releasedState(context: ParticipantContext, job: CupProofAdmissionJob) {
  const state = resolveCupProofWriter(context.gate.document.state, cupProofWriterToken(job), cupProofReservation(job))
  if (!state) throw new Error('Cup proof reservation changed.')
  return state
}

async function outcomeWrites(config: ApiConfig, context: ParticipantContext, row: OrderedCupAttempt, stored: Parameters<typeof proofChange>[0]): Promise<CupWrite[]> {
  const job = stored.job
  const writes: CupWrite[] = [participantWrite(row, context.participant?.etag)]
  if (job.verification?.kind !== 'verified') return writes
  const complete = row.receipts.length === row.attempt.rounds.length
  const projectionId = complete ? finalCupProjectionId(row) : cupRoundProjectionId(row, job.id)
  if (complete) {
    await requireAccountNotDeleting(config, row.userId)
    writes.push(...await bestWrites(config, context, row, job), ...await completionWrite(config, context, row, job.receivedAt))
  }
  writes.push(proofChange(stored, { verification: job.verification, resolution: {
    kind: 'projected', projectionId, proofHash: job.verification.receipt.proofHash,
  } }).write)
  return writes
}

function outcomeAlreadyReconciled(row: OrderedCupAttempt, job: CupProofAdmissionJob): boolean {
  return job.resolution?.kind === 'projected' || Boolean(job.resolution && row.pendingJobId !== job.id) ||
    Boolean(row.retired || row.abandoning) || (!job.resolution && job.verification?.kind !== 'verified')
}

/** Atomically reconcile the ordered receipt, terminal job, gate and, for a
 * completed Cup, monotonic best plus one durable completion intent. */
export async function commitPartitionedCupOutcome(config: ApiConfig, ref: PartitionProofRef): Promise<OrderedCupAttempt> {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const { context, stored } = await observeAdmittedProof(config, ref)
    const row = context.participant?.row
    if (!row) throw new Error('Admitted proof has no participant.')
    const job = stored.job
    if (outcomeAlreadyReconciled(row, job)) return row
    if (!matchingCupProofWriter(context.gate.document.state, job)) throw new Error('Missing proof reservation.')
    const next = applyOrderedCupOutcome(row, job)
    const writes = await outcomeWrites(config, context, next, stored)
    if (await commitParticipant(context, releasedState(context, job), writes)) return next
  }
  return cupConflict('Cup outcome changed. Retry.')
}

async function cancellationWrites(context: ParticipantContext, row: OrderedCupAttempt) {
  const state = context.gate.document.state
  const reservation = state.writers.find(writer => writer.proof?.userId === row.userId)
  if (!reservation?.proof) return { state, writes: [] as CupWrite[] }
  const stored = await readPartitionProof(context.repository, { userId: row.userId, week: row.attempt.week },
    reservation.proof.jobId, context.gate.sessionToken)
  if (!stored || stored.job.id !== row.pendingJobId || stored.job.session.setup.cup?.attemptId !== row.attempt.id)
    throw new Error('Cup cancellation proof identity changed.')
  return { state: releasedState(context, stored.job), writes: stored.job.resolution ? [] : [
    proofChange(stored, { resolution: { kind: 'cancelled' } }).write,
  ] }
}

/** Abandon only the current unfinished generation, preserving the prior best. */
export async function abandonPartitionedCup(config: ApiConfig, ref: OrderedAttemptRef, expectedId: string) {
  await requireAccountNotDeleting(config, ref.userId)
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const context = await observeParticipant(config, ref)
    const row = context.participant?.row
    if (!row || row.retired) return cupConflict('Cup attempt unavailable.')
    if (finishedAttemptIncludes(row, expectedId)) return row
    if (row.attempt.id !== expectedId || row.receipts.length === row.attempt.rounds.length)
      return cupConflict('Complete or restart the current Cup result instead.')
    if (row.abandoning || (!row.session && !row.roundIssued && !row.receipts.length)) return row
    const next = { ...row, abandoning: true as const }
    const cancelled = await cancellationWrites(context, row)
    if (await commitParticipant(context, cancelled.state, [participantWrite(next, context.participant?.etag), ...cancelled.writes])) return next
  }
  return cupConflict('Cup abandonment changed. Retry.')
}

/** Preserve published rank facts, remove public identity, cancel
 * pending proof in the same partition. An already-earned completion intent
 * survives voluntary withdrawal, matching the legacy reward contract. */
export async function withdrawPartitionedCup(config: ApiConfig, ref: OrderedAttemptRef) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const context = await observeParticipant(config, ref)
    const row = context.participant?.row
    if (!row || row.retirementComplete) return row
    const address = verifiedCupScoreAddress(ref.userId, ref.week)
    const score = await context.repository.read<StoredScore>(address.id, context.gate.sessionToken)
    const retired = nextRetirement(address, score?.document, ref.userId, row.attempt.revision, false)
    const next = { ...row, retired: true as const, retirementComplete: true as const }
    const cancelled = await cancellationWrites(context, row)
    const writes: CupWrite[] = [participantWrite(next, context.participant?.etag), ...cancelled.writes]
    if (retired) writes.push(score ? { kind: 'replace', document: retired, etag: score.etag } : { kind: 'create', document: retired })
    if (await commitParticipant(context, cancelled.state, writes)) return next
  }
  return cupConflict('Cup withdrawal changed. Retry.')
}

