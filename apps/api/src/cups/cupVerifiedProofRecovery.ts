import type { ApiConfig } from '../infrastructure/config.js'
import { sameCupProofReservation, type CupProofReservation } from '../../../../src/domain/race/cupProofReservation.js'
import { readCupLifecycle } from './cupLifecycleStore.js'
import { cupProofReservation, readCupProofAdmission, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { cupVerificationAvailable } from './cupProofVerification.js'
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
  return job.resolution || cupVerificationAvailable(job.verification, now) ? job : undefined
}

/** Bounded exact discovery, not a cross-partition zero-count query. Verified
 * jobs awaiting projection are deliberately retained for the next checkpoint.
 * The caller receives failures after other eligible work has been attempted. */
export async function recoverCupProofs(config: ApiConfig, week: number,
  processor: Pick<CupVerifiedProofProcessor, 'process'> = createCupVerifiedProofProcessor(config), now = Date.now()): Promise<number> {
  const state = (await readCupLifecycle(config, week, 'Strong'))?.state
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
      await processor.process({ userId: job.userId, jobId: job.id })
      attempted++
    } catch (error) { failures.push(error) }
  }
  if (failures.length) throw new AggregateError(failures, 'One or more admitted Cup proof recoveries failed.')
  return attempted
}
