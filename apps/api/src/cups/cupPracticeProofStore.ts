import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { isDigest } from '../tracks/trackBackup.js'
import { validSetup, MAX_REPLAY_BYTES } from '../verification/replayContract.js'

const JOB_ID = 'cup-practice-proof-v1'
export const MAX_PRACTICE_ISSUES_PER_DAY = 8
const MAX_ITEM_BYTES = 1_200_000

export interface PracticeProofRef {
  readonly userId: string
  readonly draftId: string
  readonly sessionId: string
}
export interface PracticeProofReceipt {
  readonly timeMicros: number
  readonly proofHash: string
}
export interface PracticeProofSubmission {
  readonly raw: string
  readonly fingerprint: string
  readonly receivedAt: number
  readonly lease?: { readonly id: string; readonly until: number }
  readonly retryAt?: number
  readonly receipt?: PracticeProofReceipt
  readonly rejected?: true
}
export interface PracticeProofJob {
  readonly id: typeof JOB_ID
  readonly kind: 'cup-practice-proof'
  readonly schemaVersion: 1
  readonly userId: string
  readonly draftId: string
  readonly session: RaceProofSession
  readonly day: number
  readonly issuedCount: number
  readonly submission?: PracticeProofSubmission
}
export interface PracticeProofStore {
  read(userId: string): Promise<{ job: PracticeProofJob; etag: string } | null>
  write(job: PracticeProofJob, etag?: string): Promise<boolean>
}
function assertSubmission(job: PracticeProofJob): void {
  const s = job.submission
  if (!s) return
  if (typeof s.raw !== 'string' || Buffer.byteLength(s.raw, 'utf8') > MAX_REPLAY_BYTES ||
      !isDigest(s.fingerprint) || !Number.isSafeInteger(s.receivedAt) ||
      s.receivedAt < job.session.issuedAt || s.receivedAt >= job.session.expiresAt ||
      (s.receipt && (s.rejected || !isDigest(s.receipt.proofHash) ||
        !Number.isSafeInteger(s.receipt.timeMicros) || s.receipt.timeMicros <= 0 || s.receipt.timeMicros > 300_000_000)))
    throw new Error('Invalid stored practice proof submission.')
}
function assertJob(job: PracticeProofJob, owner: string): void {
  if (job.id !== JOB_ID || job.kind !== 'cup-practice-proof' || job.schemaVersion !== 1 || job.userId !== owner ||
      !isDigest(job.draftId) || !job.session?.setup?.cup || job.session.userId !== owner ||
      !validSetup(job.session.setup) || job.session.setup.cup.roundIndex !== 0 ||
      !isDigest(job.session.revision) || !isDigest(job.session.trackId) || !isDigest(job.session.physicsVersion) ||
      !Number.isSafeInteger(job.day) || !Number.isSafeInteger(job.issuedCount) ||
      job.issuedCount < 1 || job.issuedCount > MAX_PRACTICE_ISSUES_PER_DAY)
    throw new Error('Invalid stored practice proof job.')
  assertSubmission(job)
}

export function newPracticeProofJob(draftId: string, session: RaceProofSession, day: number, issuedCount: number): PracticeProofJob {
  return { id: JOB_ID, kind: 'cup-practice-proof', schemaVersion: 1, userId: session.userId, draftId, session, day, issuedCount }
}

/** One bounded owner-only slot; pending proof cannot be overwritten by issuance.
 * Account purge already removes the entire players partition. No TTL for accepted work. */
export function cosmosPracticeProofStore(config: ApiConfig): PracticeProofStore {
  const container = cosmosContainer(config, 'players')
  return {
    async read(userId) {
      await requireAccountNotDeleting(config, userId)
      try {
        const { resource } = await withCosmosRetry(() => container.item(JOB_ID, userId).read<PracticeProofJob & { _etag: string }>())
        if (!resource) return null
        assertJob(resource, userId)
        if (!resource._etag) throw new Error('Missing practice proof ETag.')
        const { draftId, session, day, issuedCount, submission } = resource
        const job = newPracticeProofJob(draftId, session, day, issuedCount)
        return { job: submission ? { ...job, submission } : job, etag: resource._etag }
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },
    async write(job, etag) {
      await requireAccountNotDeleting(config, job.userId)
      assertJob(job, job.userId)
      if (Buffer.byteLength(JSON.stringify(job), 'utf8') > MAX_ITEM_BYTES) throw new Error('Practice proof item exceeds budget.')
      try {
        if (etag) await container.item(job.id, job.userId).replace(job, { accessCondition: { type: 'IfMatch', condition: etag } })
        else await container.items.create(job)
        return true
      } catch (error) {
        if ((!etag && isConflictError(error)) || (etag && isPreconditionFailedError(error))) return false
        throw error
      }
    },
  }
}

export type PracticeProofMutation = { readonly next?: PracticeProofJob; readonly result: PracticeProofJob }
export async function changePracticeProof(store: PracticeProofStore, userId: string,
  mutate: (job: PracticeProofJob | undefined) => PracticeProofMutation): Promise<PracticeProofJob> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await store.read(userId)
    const { next, result } = mutate(current?.job)
    if (!next || await store.write(next, current?.etag)) return result
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Practice proof changed. Retry.')
}
export function requirePracticeProof(job: PracticeProofJob | undefined, ref: PracticeProofRef): PracticeProofJob {
  if (!job || job.userId !== ref.userId || job.draftId !== ref.draftId || job.session.sessionId !== ref.sessionId)
    throw new HttpError(HTTP_STATUS.conflict, 'Practice proof session changed.')
  return job
}
export function practiceProofRef(job: PracticeProofJob): PracticeProofRef {
  return { userId: job.userId, draftId: job.draftId, sessionId: job.session.sessionId }
}
