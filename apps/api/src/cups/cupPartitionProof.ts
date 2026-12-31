import { randomUUID } from 'node:crypto'
import { MIXED_DRIFT_INDEX } from '../../../../src/domain/race/mixedCup.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { ReplayProofRejected } from '../verification/replayErrors.js'
import { raceVerifier } from '../verification/raceVerifier.js'
import { physicsVersion } from '../verification/replayVerification.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../verification/replayVerifier.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'
import { digest } from '../tracks/trackBackup.js'
import { assertCupProofJob, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { matchingCupProofWriter } from './cupProofGate.js'
import { CUP_PROOF_LEASE_MS, CUP_PROOF_RETRY_MS, cupVerificationAvailable, ownsCupVerificationLease, type CupProofVerification } from './cupProofVerification.js'
import { verifiedRound } from './cupVerifiedRoundStore.js'
import { commitParticipant, cupConflict, observeParticipant, partitionSelection, readPartitionProof, PARTITION_RETRIES, type ParticipantContext } from './cupPartitionParticipant.js'
import type { CupWrite } from './cupPartitionRepository.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'

export interface PartitionProofRef extends OrderedAttemptRef { readonly jobId: string }
type ProofChanges = Pick<CupProofAdmissionJob, 'verification' | 'resolution'>
type StoredProof = NonNullable<Awaited<ReturnType<typeof readPartitionProof>>>

export async function observeAdmittedProof(config: ApiConfig, ref: PartitionProofRef) {
  const context = await observeParticipant(config, ref)
  const stored = await readPartitionProof(context.repository, ref, ref.jobId, context.gate.sessionToken)
  if (!stored) throw new Error('Admitted Cup proof disappeared.')
  if (!stored.job.resolution && !matchingCupProofWriter(context.gate.document.state, stored.job))
    return cupConflict('Cup proof is not admitted.')
  return { context, stored }
}

export function proofChange(stored: StoredProof, update: ProofChanges): { job: CupProofAdmissionJob; write: CupWrite } {
  const { verification: _verification, resolution: _resolution, ...immutable } = stored.job
  const job = { ...immutable, ...update }
  assertCupProofJob(job, { userId: job.userId, jobId: job.id })
  // The tape may be >1 MB. Patch only mutable fields, including null-removal
  // via conditional remove when the previously observed field exists.
  const operations: ({ op: 'set'; path: string; value: ReturnType<typeof JSON.parse> } | { op: 'remove'; path: string })[] = []
  if (update.verification) operations.push({ op: 'set', path: '/verification', value: JSON.parse(JSON.stringify(update.verification)) })
  else if (stored.job.verification) operations.push({ op: 'remove', path: '/verification' })
  if (update.resolution) operations.push({ op: 'set', path: '/resolution', value: JSON.parse(JSON.stringify(update.resolution)) })
  else if (stored.job.resolution) operations.push({ op: 'remove', path: '/resolution' })
  if (!operations.length) throw new Error('Empty Cup proof change.')
  return { job, write: { kind: 'patch', id: job.id, etag: stored.etag, body: { operations } } }
}

async function leaseProof(config: ApiConfig, ref: PartitionProofRef, leaseId: string, clock: () => number) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const { context, stored } = await observeAdmittedProof(config, ref)
    const now = clock()
    if (stored.job.resolution || !cupVerificationAvailable(stored.job.verification, now)) return stored.job
    const next = proofChange(stored, { verification: { kind: 'leased', leaseId, until: now + CUP_PROOF_LEASE_MS } })
    if (await commitParticipant(context, context.gate.document.state, [next.write])) return next.job
  }
  return cupConflict('Cup proof lease changed. Retry.')
}

interface Finish { readonly update: ProofChanges; readonly extra?: readonly CupWrite[] }
async function finishProof(config: ApiConfig, ref: PartitionProofRef, leaseId: string, finish: Finish, clock: () => number) {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const { context, stored } = await observeAdmittedProof(config, ref)
    if (stored.job.resolution || !ownsCupVerificationLease(stored.job.verification, leaseId, clock())) return stored.job
    const next = proofChange(stored, finish.update)
    if (await commitParticipant(context, context.gate.document.state, [next.write, ...(finish.extra ?? [])])) return next.job
  }
  return cupConflict('Cup proof lease changed. Retry.')
}

async function frozenContent(context: ParticipantContext, job: CupProofAdmissionJob): Promise<string> {
  const round = job.session.setup.cup
  if (!round || job.session.physicsVersion !== await physicsVersion(job.session.physicsVersion)) throw new Error('Pending Cup proof requires its original verifier build.')
  const selection = await partitionSelection(context.repository, context.gate)
  const courseId = selection.snapshot.trackIds[round.roundIndex]
  const driftSeconds = round.roundIndex === MIXED_DRIFT_INDEX ? selection.snapshot.calibration?.driftSeconds : undefined
  if (!courseId || selection.revision !== round.revision || driftSeconds !== round.driftSeconds ||
      digest(JSON.stringify(['weekly-cup-course', courseId])) !== job.session.trackId)
    throw new Error('Admitted Cup round identity changed.')
  return courseId
}

async function verifyProof(config: ApiConfig, job: CupProofAdmissionJob, verify: (request: ReplayWorkerRequest) => Promise<VerifiedProof>) {
  const ref = { userId: job.userId, week: job.week, jobId: job.id }
  const { context } = await observeAdmittedProof(config, ref)
  const course = await readRemoteCupCourse(config, await frozenContent(context, job))
  if (!course || course.contentDigest !== job.session.revision) throw new Error('Admitted Cup course unavailable or changed.')
  return verify({ session: job.session, userId: job.userId, content: course.content, raw: job.raw, receivedAt: job.receivedAt })
}

/** Verifier I/O occurs outside transactions. An expired/replaced lease cannot
 * commit its result or ghost. Large tapes stay untouched by state patches. */
export async function processPartitionedCupProof(config: ApiConfig, ref: PartitionProofRef, clock = Date.now,
  verify: (request: ReplayWorkerRequest) => Promise<VerifiedProof> = request => raceVerifier.verify(request)) {
  const leaseId = randomUUID()
  const job = await leaseProof(config, ref, leaseId, clock)
  if (job.resolution || !ownsCupVerificationLease(job.verification, leaseId, clock())) return job
  const started = performance.now()
  let proof: VerifiedProof
  try {
    proof = await verifyProof(config, job, verify)
  } catch (error) {
    if (error instanceof ReplayProofRejected)
      return finishProof(config, ref, leaseId, { update: { resolution: { kind: 'rejected' } } }, clock)
    const verification: CupProofVerification = { kind: 'retry', retryAt: clock() + CUP_PROOF_RETRY_MS }
    await finishProof(config, ref, leaseId, { update: { verification } }, clock)
    throw error
  }
  const { row, receipt } = verifiedRound(job, proof, Math.round(performance.now() - started))
  return finishProof(config, ref, leaseId, { update: { verification: { kind: 'verified', receipt } },
    extra: [{ kind: 'create', document: row }] }, clock)
}
