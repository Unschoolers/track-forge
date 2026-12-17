import type { ApiConfig } from '../infrastructure/config.js'
import { sameCupProofReservation, type CupProofReservation } from '../../../../src/domain/race/cupProofReservation.js'
import { readCupLifecycle } from './cupLifecycleStore.js'
import { cupProofReservation, readCupProofAdmission, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { abandonOfficialCupAttempt, retireOfficialCupAttempt } from './cupOrderedAttemptRetirement.js'
import { hasVerifiedScoring, projectCompletedVerifiedAttempt } from './cupVerifiedScoreProjection.js'
import { cupVerificationAvailable } from './cupProofVerification.js'
import { commitOrderedCupOutcome, readOrderedCupAttempt } from './cupOrderedAttemptStore.js'
import { createCupVerifiedProofProcessor, type CupVerifiedProofProcessor } from './cupVerifiedProofProcessor.js'

// Inline recovery must stay within the existing isolated verifier capacity.
const MAX_RECOVERY_JOBS = 2

function readyAt(job: CupProofAdmissionJob): number {
  if (job.resolution) return 0
  if (job.verification?.kind === 'retry') return job.verification.retryAt
  if (job.verification?.kind === 'leased') return job.verification.until
  return job.receivedAt
}

async function recoverableJob(config: ApiConfig, week: number, proof: CupProofReservation, now: number) {
  const job = await readCupProofAdmission(config, { userId: proof.userId, jobId: proof.jobId })
  if (!job || job.week !== week || !sameCupProofReservation(cupProofReservation(job), proof))
    throw new Error('Admitted Cup proof recovery identity is missing or changed.')
  const attempt = (await readOrderedCupAttempt(config, { userId: job.userId, week }))?.row
  if (attempt?.retired || attempt?.abandoning || job.resolution || cupVerificationAvailable(job.verification, now)) return job
  return recoverableVerifiedJob(config, job, attempt)
}

async function recoverableVerifiedJob(config: ApiConfig, job: CupProofAdmissionJob,
  attempt: import('./cupOrderedAttempt.js').OrderedCupAttempt | undefined): Promise<CupProofAdmissionJob | undefined> {
  if (job.verification?.kind !== 'verified') return
  if (!attempt || attempt.attempt.id !== job.session.setup.cup?.attemptId)
    throw new Error('Verified Cup attempt is missing or changed.')
  if (attempt.pendingJobId === job.id) return job
  if (!attempt.receipts.some(receipt => receipt.jobId === job.id))
    throw new Error('Verified Cup receipt is not bound to its attempt.')
  // A completed final round is recoverable without invoking the verifier again.
  return attempt.receipts.at(-1)?.jobId === job.id && attempt.receipts.length === attempt.attempt.rounds.length &&
    await hasVerifiedScoring(config, attempt) ? job : undefined
}

async function recoverJob(config: ApiConfig, job: CupProofAdmissionJob, processor: Pick<CupVerifiedProofProcessor, 'process'>): Promise<void> {
  const attemptRef = { userId: job.userId, week: job.week }
  const attempt = (await readOrderedCupAttempt(config, attemptRef))?.row
  if (attempt?.retired) {
    await retireOfficialCupAttempt(config, attemptRef)
    return
  }
  if (attempt?.abandoning) {
    await abandonOfficialCupAttempt(config, attemptRef, attempt.attempt.id)
    return
  }
  const ref = { userId: job.userId, jobId: job.id }
  const outcome = await processor.process(ref)
  if (!outcome.resolution && outcome.verification?.kind !== 'verified') return
  const updated = await commitOrderedCupOutcome(config, ref)
  if (updated.retired) await retireOfficialCupAttempt(config, attemptRef)
  else if (updated.abandoning) await abandonOfficialCupAttempt(config, attemptRef, updated.attempt.id)
  else await projectCompletedVerifiedAttempt(config, updated)
}

/** Bounded exact discovery, not a cross-partition zero-count query. Verified
 * round receipts are reconciled even after a crash; a completed final round
 * is projected from the ordered receipts before releasing its reservation.
 * The caller receives failures after other eligible work has been attempted. */
export async function recoverCupProofs(config: ApiConfig, week: number,
  processor: Pick<CupVerifiedProofProcessor, 'process'> = createCupVerifiedProofProcessor(config), now = Date.now()): Promise<number> {
  const state = (await readCupLifecycle(config, week, 'current'))?.state
  if (!state) return 0
  const pending: CupProofAdmissionJob[] = []
  const failures: unknown[] = []
  for (const writer of state.writers) {
    if (writer.week !== week || !writer.proof) continue
    try {
      const job = await recoverableJob(config, week, writer.proof, now)
      if (job) pending.push(job)
    } catch (error) { failures.push(error) }
  }
  pending.sort((left, right) => readyAt(left) - readyAt(right))
  let attempted = 0
  for (const job of pending.slice(0, MAX_RECOVERY_JOBS)) {
    try {
      await recoverJob(config, job, processor)
      attempted++
    } catch (error) { failures.push(error) }
  }
  if (failures.length) throw new AggregateError(failures, 'One or more admitted Cup proof recoveries failed.')
  return attempted
}
