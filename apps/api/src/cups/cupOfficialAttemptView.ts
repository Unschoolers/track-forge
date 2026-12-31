import type { ApiConfig } from '../infrastructure/config.js'
import { readOrderedCupAttempt } from './cupOrderedAttemptStore.js'
import { readCupProofAdmission, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { observeParticipant, readPartitionProof } from './cupPartitionParticipant.js'
import { hasCupProofReservation, matchingCupProofWriter } from './cupProofGate.js'
import { finalCupProofRef, finalCupProjectionId, verifiedCupRoundTimeMs } from './cupVerifiedScore.js'
import { cupAllowances } from './cupAttemptLimits.js'
import { cupStartsUsed, type OrderedAttemptRef, type OrderedCupAttempt } from './cupOrderedAttempt.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { MIXED_CUP_SCORING, type MixedCupRoundResult } from '../../../../src/domain/race/mixedCup.js'
import type { CupRoundReceipt } from './cupProofVerification.js'

function publicSession(session: RaceProofSession) {
  const { sessionId, trackId, revision, physicsVersion, setup, issuedAt, expiresAt } = session
  return { sessionId, trackId, revision, physicsVersion, setup, issuedAt, expiresAt }
}

function mixedRoundResult(receipt: CupRoundReceipt): MixedCupRoundResult {
  return receipt.driftPoints === undefined ? { kind: 'race', timeMicros: receipt.timeMicros }
    : { kind: 'drift', score: receipt.driftPoints }
}

export function publicProofStatus(job: CupProofAdmissionJob, mixed = false) {
  const sessionId = job.session.sessionId
  if (job.resolution?.kind === 'projected' && job.verification?.kind === 'verified') {
    const { receipt } = job.verification
    return { sessionId, status: 'verified' as const, timeMs: verifiedCupRoundTimeMs(receipt.timeMicros),
      ...(mixed ? { result: mixedRoundResult(receipt) } : {}) }
  }
  if (job.resolution?.kind === 'cancelled') return { sessionId, status: 'cancelled' as const }
  if (job.resolution?.kind === 'rejected') return { sessionId, status: 'rejected' as const }
  return { sessionId, status: 'pending' as const }
}

type AttemptStatus = 'ready' | 'issued' | 'staged' | 'pending' | 'finalizing' | 'complete' | 'abandoning' | 'withdrawn' | 'closed'

interface ProofReader {
  read(jobId: string): Promise<CupProofAdmissionJob | undefined>
  admitted(job: CupProofAdmissionJob): Promise<boolean>
}

async function pendingStatus(proofs: ProofReader, row: OrderedCupAttempt, jobId: string): Promise<AttemptStatus> {
  const job = await proofs.read(jobId)
  if (!job || job.week !== row.attempt.week || job.session.setup.cup?.attemptId !== row.attempt.id)
    throw new Error('Official Cup pending proof identity changed.')
  return job.resolution || await proofs.admitted(job) ? 'pending' : 'staged'
}

async function attemptStatus(proofs: ProofReader, row: OrderedCupAttempt, now: number, endsAt: number): Promise<AttemptStatus> {
  if (row.retired) return 'withdrawn'
  if (row.abandoning) return 'abandoning'
  if (row.pendingJobId) return pendingStatus(proofs, row, row.pendingJobId)
  const final = finalCupProofRef(row)
  if (final) {
    const job = await proofs.read(final.jobId)
    if (!job || job.week !== row.attempt.week || job.session.setup.cup?.attemptId !== row.attempt.id)
      throw new Error('Official Cup final proof is missing or changed.')
    if (job.resolution?.kind !== 'projected') return 'finalizing'
    if (job.resolution.projectionId !== finalCupProjectionId(row)) throw new Error('Official Cup final projection identity changed.')
    return 'complete'
  }
  if (now >= Math.min(endsAt, row.attempt.endsAt)) return 'closed'
  return row.session && row.session.expiresAt > now ? 'issued' : 'ready'
}

async function observeAttempt(config: ApiConfig, ref: OrderedAttemptRef): Promise<{ row: OrderedCupAttempt | undefined; proofs: ProofReader }> {
  if (usesCupPartition(ref.week)) {
    const { repository, gate, participant } = await observeParticipant(config, ref)
    return { row: participant?.row, proofs: {
      read: async jobId => (await readPartitionProof(repository, ref, jobId, gate.sessionToken))?.job,
      admitted: async job => {
        if (!matchingCupProofWriter(gate.document.state, job)) throw new Error('Partitioned Cup proof is missing its admission.')
        return true
      },
    } }
  }
  return { row: (await readOrderedCupAttempt(config, ref))?.row, proofs: {
    read: jobId => readCupProofAdmission(config, { userId: ref.userId, jobId }),
    admitted: job => hasCupProofReservation(config, job),
  } }
}

export async function readOfficialAttemptView(config: ApiConfig, ref: OrderedAttemptRef, now: number, endsAt: number) {
  const { row, proofs } = await observeAttempt(config, ref)
  if (!row) return null
  const status = await attemptStatus(proofs, row, now, endsAt)
  const { attempt } = row
  return { status, week: attempt.week, revision: attempt.revision, attemptId: attempt.id,
    physicsVersion: attempt.physicsVersion, endsAt: Math.min(endsAt, attempt.endsAt),
    ...(attempt.playerTuning ? { playerTuning: attempt.playerTuning } : {}),
    ...(attempt.calibration ? { scoring: MIXED_CUP_SCORING, mixedRoundResults: row.receipts.map(({ receipt }) => mixedRoundResult(receipt)) } : {}),
    roundCount: attempt.rounds.length, roundTimesMs: row.receipts.map(entry => verifiedCupRoundTimeMs(entry.receipt.timeMicros)),
    ...cupAllowances(cupStartsUsed(row), row.restartsUsed ?? 0, attempt.rounds.length, row.issuedCount),
    roundRestartRequired: Boolean(row.roundIssued || row.session),
    ...(status === 'issued' && row.session ? { session: publicSession(row.session) } : {}) }
}
