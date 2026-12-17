import type { ApiConfig } from '../infrastructure/config.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'
import { admitPartitionedCupProof } from './cupPartitionAdmission.js'
import { observeParticipant } from './cupPartitionParticipant.js'
import { observeAdmittedProof, processPartitionedCupProof, type PartitionProofRef } from './cupPartitionProof.js'
import { commitPartitionedCupOutcome } from './cupPartitionOutcome.js'

/** Finish exactly the accepted job. A retry after a lost acknowledgement
 * reads the durable terminal result instead of creating a new admission. */
export async function reconcilePartitionedProof(config: ApiConfig, ref: PartitionProofRef, clock = Date.now) {
  const job = await processPartitionedCupProof(config, ref, clock)
  if (job.resolution || job.verification?.kind === 'verified')
    await commitPartitionedCupOutcome(config, ref)
  return (await observeAdmittedProof(config, ref)).stored.job
}

export async function submitPartitionedCupRound(config: ApiConfig, input: Parameters<typeof admitPartitionedCupProof>[1], clock = Date.now) {
  await requireAccountNotDeleting(config, input.userId)
  const accepted = await admitPartitionedCupProof(config, input, clock)
  return reconcilePartitionedProof(config, { userId: input.userId, week: input.week, jobId: accepted.id }, clock)
}

/** Resume accepted work without the admission deadline or suspension check.
 * Abandonment and withdrawal already cancel reservations atomically. */
export async function resumePartitionedCupRound(config: ApiConfig, ref: OrderedAttemptRef, clock = Date.now) {
  await requireAccountNotDeleting(config, ref.userId)
  const { participant } = await observeParticipant(config, ref)
  const row = participant?.row
  if (!row?.pendingJobId || row.retired || row.abandoning) return row
  await reconcilePartitionedProof(config, { ...ref, jobId: row.pendingJobId }, clock)
  return (await observeParticipant(config, ref)).participant?.row
}
