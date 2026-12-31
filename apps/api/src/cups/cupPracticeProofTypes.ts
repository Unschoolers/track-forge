import type { RaceProofSession } from '../verification/replayVerification.js'
import type { MixedCupCalibration } from '../../../../src/domain/race/mixedCup.js'

export const JOB_ID = 'cup-practice-proof-v1'

export interface PracticeProofRef {
  readonly userId: string
  readonly draftId: string
  readonly sessionId: string
}
export interface PracticeProofReceipt {
  readonly timeMicros: number
  readonly driftPoints?: number
  readonly proofHash: string
  readonly verificationMs?: number
}
export interface PracticeProofSubmission {
  readonly raw: string
  readonly fingerprint: string
  readonly receivedAt: number
  readonly lease?: { readonly id: string; readonly until: number }
  readonly retryAt?: number
  readonly receipt?: PracticeProofReceipt
  readonly rejected?: true
  readonly retiredAt?: number
}
export interface PracticeProofJob {
  readonly id: typeof JOB_ID
  readonly kind: 'cup-practice-proof'
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly userId: string
  readonly draftId: string
  readonly session: RaceProofSession
  readonly calibration?: MixedCupCalibration
  readonly day: number
  readonly issuedCount: number
  readonly submission?: PracticeProofSubmission
}
export interface PracticeProofStore {
  read(userId: string): Promise<{ job: PracticeProofJob; etag: string } | null>
  write(job: PracticeProofJob, etag?: string, content?: string): Promise<boolean>
}

export function practiceProofPending(job: PracticeProofJob): boolean {
  const submission = job.submission
  return !!submission && !submission.receipt && !submission.rejected && submission.retiredAt === undefined
}

export { matchesPracticeCalibration } from '../../../../src/domain/race/mixedCup.js'
