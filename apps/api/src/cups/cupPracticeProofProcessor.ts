import { randomUUID } from 'node:crypto'
import { ReplayProofRejected } from '../verification/replayErrors.js'
import type { ReplayWorkerRequest, VerifiedProof } from '../verification/replayVerifier.js'
import { changePracticeProof, requirePracticeProof, type PracticeProofRef, type PracticeProofStore, type PracticeProofSubmission } from './cupPracticeProofStore.js'
import { matchesPracticeCalibration, type PracticeProofJob } from './cupPracticeProofTypes.js'

const LEASE_MS = 60_000
const RETRY_MS = 15_000
interface Dependencies {
  readonly store: PracticeProofStore
  readonly course: (ref: PracticeProofRef) => Promise<string>
  readonly verify: (request: ReplayWorkerRequest) => Promise<VerifiedProof>
  readonly now?: () => number
}

/** No HTTP state, user credentials, ranking or grant dependencies. The same
 * processor can be invoked by an inline dispatcher or future background worker. */
export class CupPracticeProofProcessor {
  constructor(private readonly dependencies: Dependencies) {}
  private now() { return (this.dependencies.now ?? Date.now)() }

  async process(ref: PracticeProofRef): Promise<void> {
    const lease = { id: randomUUID(), until: this.now() + LEASE_MS }
    const job = await changePracticeProof(this.dependencies.store, ref.userId, current => {
      const row = requirePracticeProof(current, ref)
      const submission = row.submission
      const now = this.now()
      if (!submission || submission.receipt || submission.rejected || submission.retiredAt !== undefined ||
          (submission.lease?.until ?? 0) > now || (submission.retryAt ?? 0) > now) return { result: row }
      const next = { ...row, submission: { ...submission, lease } }
      return { next, result: next }
    })
    const submission = job.submission
    if (submission?.lease?.id !== lease.id) return
    let outcome: Pick<PracticeProofSubmission, 'receipt' | 'rejected' | 'retryAt'>
    try {
      const content = await this.dependencies.course(ref)
      const started = performance.now()
      const proof = await this.dependencies.verify({ session: job.session, userId: ref.userId,
        content, raw: submission.raw, receivedAt: submission.receivedAt })
      outcome = verifiedOutcome(job, proof, Math.round(performance.now() - started))
    } catch (error) {
      if (error instanceof ReplayProofRejected) outcome = { rejected: true }
      else {
        await this.finish(ref, lease.id, { retryAt: this.now() + RETRY_MS })
        throw error
      }
    }
    await this.finish(ref, lease.id, outcome)
  }

  private async finish(ref: PracticeProofRef, leaseId: string,
    outcome: Pick<PracticeProofSubmission, 'receipt' | 'rejected' | 'retryAt'>): Promise<void> {
    await changePracticeProof(this.dependencies.store, ref.userId, current => {
      const row = requirePracticeProof(current, ref)
      const submission = row.submission
      if (submission?.lease?.id !== leaseId || submission.lease.until <= this.now()) return { result: row }
      const { raw, fingerprint, receivedAt } = submission
      const next = { ...row, submission: { raw, fingerprint, receivedAt, ...outcome } }
      return { next, result: next }
    })
  }
}

function verifiedOutcome(job: PracticeProofJob,
  proof: VerifiedProof, verificationMs: number): Pick<PracticeProofSubmission, 'receipt' | 'rejected'> {
  const round = job.session.setup.cup?.roundIndex
  if (round === undefined || !matchesPracticeCalibration(job.calibration, round, proof)) return { rejected: true }
  return { receipt: { timeMicros: proof.timeMicros, proofHash: proof.proofHash, verificationMs,
    ...(proof.driftPoints === undefined ? {} : { driftPoints: proof.driftPoints }) } }
}

export interface PracticeProofDispatcher { dispatch(ref: PracticeProofRef): Promise<void> }
export function inlinePracticeProofDispatcher(processor: CupPracticeProofProcessor): PracticeProofDispatcher {
  return { dispatch: ref => processor.process(ref) }
}
