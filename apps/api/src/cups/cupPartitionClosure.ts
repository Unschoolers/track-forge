import type { ApiConfig } from '../infrastructure/config.js'
import { beginCupFinalization, commitCupFinalization, reapUnstartedCupWriters, validFrozenCupTimes, MAX_FROZEN_CUP_TIMES } from '../../../../src/domain/race/cupLifecycle.js'
import { CupFinalizingError } from './cupEffectiveSchedule.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { commitPartitionedCupMutation } from './cupPartitionSchedule.js'
import { partitionSelection, requirePartitionGate, PARTITION_RETRIES, readPartitionProof } from './cupPartitionParticipant.js'
import { WITHDRAWN_CUP_RANK } from './cupScoreRecordKinds.js'
import { processPartitionedCupProof, type PartitionProofRef } from './cupPartitionProof.js'
import { commitPartitionedCupOutcome } from './cupPartitionOutcome.js'
import { cupVerificationAvailable } from './cupProofVerification.js'
import { cupProofReservation } from './cupProofAdmissionStore.js'
import { sameCupProofReservation } from '../../../../src/domain/race/cupProofReservation.js'

/** Close admission first, then drain accepted work. A gate read's session
 * token covers all earlier score commits because every mutation CASes that
 * same gate. Commit the distribution only against the observed ETag. */
export async function finalizePartitionedCup(config: ApiConfig, week: number, clock = Date.now): Promise<readonly number[]> {
  const repository = createCupRepository(config, week)
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const gate = await requirePartitionGate(repository, week)
    const { state, revision, effectiveWindow } = gate.document
    const identity = { week, revision, endsAt: effectiveWindow.endsAt }
    const saved = state.finalization?.frozenTimes ?? state.committed?.frozenTimes
    if (saved !== undefined) return saved
    const closed = beginCupFinalization(reapUnstartedCupWriters(state, clock()), identity, clock())
    if (!closed) throw new CupFinalizingError()
    if (closed !== state) {
      await commitPartitionedCupMutation(repository, gate, closed, [])
      continue
    }
    if (state.writers.length) throw new CupFinalizingError()
    const selection = await partitionSelection(repository, gate)
    const times = await repository.query<number>({
      query: `SELECT TOP ${MAX_FROZEN_CUP_TIMES + 1} VALUE c.timeMs FROM c WHERE (c.kind = @live OR c.kind = @withdrawn) AND c.car = @car ORDER BY c.timeMs ASC`,
      parameters: [{ name: '@live', value: 'casual-cup-best' }, { name: '@withdrawn', value: WITHDRAWN_CUP_RANK },
        { name: '@car', value: selection.snapshot.car }],
    }, { sessionToken: gate.sessionToken })
    if (!validFrozenCupTimes(times)) throw new Error('Invalid frozen Cup standings.')
    const next = commitCupFinalization(state, identity, times)
    if (!next) throw new CupFinalizingError()
    if (await commitPartitionedCupMutation(repository, gate, next, [])) return times
  }
  throw new CupFinalizingError()
}

const MAX_RECOVERY_JOBS = 2

/** Discover only durable reservations, never infer completion from an empty
 * cross-partition query. Recover independently of the admission deadline. */
export async function recoverPartitionedCup(config: ApiConfig, week: number, clock = Date.now,
  process: (config: ApiConfig, ref: PartitionProofRef, clock: () => number) => ReturnType<typeof processPartitionedCupProof> = processPartitionedCupProof) {
  const repository = createCupRepository(config, week)
  const gate = await requirePartitionGate(repository, week)
  const failures: unknown[] = []
  let attempted = 0
  for (const writer of gate.document.state.writers) {
    if (attempted >= MAX_RECOVERY_JOBS) break
    if (!writer.proof) continue
    const ref = { userId: writer.proof.userId, week, jobId: writer.proof.jobId }
    try {
      const stored = await readPartitionProof(repository, ref, ref.jobId, gate.sessionToken)
      if (!stored || !sameCupProofReservation(writer.proof, cupProofReservation(stored.job)))
        throw new Error('Cup recovery reservation identity changed.')
      const { job } = stored
      if (!job.resolution && job.verification?.kind !== 'verified' && !cupVerificationAvailable(job.verification, clock())) continue
      attempted++
      const result = await process(config, ref, clock)
      if (result.resolution || result.verification?.kind === 'verified') await commitPartitionedCupOutcome(config, ref)
    } catch (error) { failures.push(error) }
  }
  if (failures.length) throw new AggregateError(failures, 'One or more admitted Cup proof recoveries failed.')
  return attempted
}
