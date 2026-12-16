import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { changePracticeProof, requirePracticeProof } from './cupPracticeProofStore.js'
import { practiceProofPending, type PracticeProofJob, type PracticeProofRef, type PracticeProofStore } from './cupPracticeProofTypes.js'

function activeLease(job: PracticeProofJob, now: number): boolean {
  return (job.submission?.lease?.until ?? 0) > now
}

export function practiceRecoveryState(job: PracticeProofJob, version: string, now: number) {
  const submission = job.submission
  if (submission?.retiredAt !== undefined) return 'retired'
  if (submission?.receipt) return 'verified'
  if (submission?.rejected) return 'rejected'
  if (!submission) return job.session.expiresAt > now ? 'issued' : 'expired'
  if (activeLease(job, now)) return 'processing'
  if (job.session.physicsVersion !== version) return 'version-mismatch'
  if ((submission.retryAt ?? 0) > now) return 'cooldown'
  return 'pending'
}

export function describePracticeRecovery(job: PracticeProofJob | undefined, version: string, now: number) {
  if (!job) return null
  const submission = job.submission
  const status = practiceRecoveryState(job, version, now)
  return { draftId: job.draftId, sessionId: job.session.sessionId,
    round: (job.session.setup.cup?.roundIndex ?? 0) + 1, physicsVersion: job.session.physicsVersion,
    status, issuedAt: job.session.issuedAt, receivedAt: submission?.receivedAt ?? null,
    retryAt: submission?.retryAt ?? null, leaseUntil: submission?.lease?.until ?? null,
    retiredAt: submission?.retiredAt ?? null, verificationMs: submission?.receipt?.verificationMs ?? null,
    timeMicros: submission?.receipt?.timeMicros ?? null,
    canRetry: status === 'pending', canRetire: status === 'version-mismatch' }
}

export function assertPracticeRetry(job: PracticeProofJob, version: string, now: number): void {
  if (practiceRecoveryState(job, version, now) !== 'pending')
    throw new HttpError(HTTP_STATUS.conflict, 'Practice verification is not ready to retry. Refresh recovery status.')
}

/** Only obsolete private practice can be retired. No competitive score, reward,
 * certificate or raw proof is manufactured. The CAS invalidates stale workers. */
export async function retireObsoletePractice(store: PracticeProofStore, ref: PracticeProofRef, version: string, now: number) {
  return changePracticeProof(store, ref.userId, current => {
    const job = requirePracticeProof(current, ref)
    const submission = job.submission
    if (submission?.retiredAt !== undefined) return { result: job }
    if (!submission || !practiceProofPending(job) || practiceRecoveryState(job, version, now) !== 'version-mismatch')
      throw new HttpError(HTTP_STATUS.conflict, 'Only obsolete private practice without an active lease can be retired.')
    const { raw, fingerprint, receivedAt } = submission
    const next = { ...job, submission: { raw, fingerprint, receivedAt, retiredAt: now } }
    return { next, result: next }
  })
}
