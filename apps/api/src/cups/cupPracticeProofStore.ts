import type { OperationInput } from '@azure/cosmos'
import { MAX_CUP_COURSE_BYTES } from '../../../../src/domain/race/remoteCupCourse.js'
import { decodeMixedCupCalibration, MIXED_DRIFT_INDEX, type MixedCupCalibration } from '../../../../src/domain/race/mixedCup.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { certificateDocument, type PracticeCertificateDocument } from './cupPracticeCertificate.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { validSetup, MAX_REPLAY_BYTES } from '../verification/replayContract.js'

import { JOB_ID, matchesPracticeCalibration, type PracticeProofJob, type PracticeProofRef, type PracticeProofStore } from './cupPracticeProofTypes.js'
export type { PracticeProofJob, PracticeProofRef, PracticeProofStore, PracticeProofSubmission, PracticeProofReceipt } from './cupPracticeProofTypes.js'
const COURSE_ID = 'cup-practice-course-v1'
export const MAX_PRACTICE_ISSUES_PER_DAY = 24
const MAX_ITEM_BYTES = 1_200_000

function assertRetirement(job: PracticeProofJob): void {
  const submission = job.submission
  if (submission?.retiredAt === undefined) return
  if (!Number.isSafeInteger(submission.retiredAt) || submission.retiredAt < submission.receivedAt ||
      submission.lease || submission.retryAt !== undefined || submission.receipt || submission.rejected)
    throw new Error('Invalid private practice retirement.')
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
function assertSession(job: PracticeProofJob, owner: string): void {
  const session = job.session
  if (!session?.setup?.cup || session.userId !== owner ||
      !validSetup(session.setup) ||
      !isDigest(session.revision) || !isDigest(session.trackId) || !isDigest(session.physicsVersion) ||
      !/^[a-f0-9-]{36}$/.test(session.sessionId) || !Number.isSafeInteger(session.issuedAt) ||
      session.issuedAt < 0 || session.expiresAt !== session.issuedAt + 900_000)
    throw new Error('Invalid stored practice proof session.')
}
function assertCalibration(job: PracticeProofJob): void {
  const cup = job.session.setup.cup
  const { calibration } = job
  if (!cup || (calibration !== undefined && (!decodeMixedCupCalibration(calibration) ||
      (cup.roundIndex !== 0 && cup.roundIndex !== MIXED_DRIFT_INDEX))) ||
      cup.driftSeconds !== (cup.roundIndex === MIXED_DRIFT_INDEX ? calibration?.driftSeconds : undefined))
    throw new Error('Invalid stored practice calibration.')
  const receipt = job.submission?.receipt
  if (receipt && !matchesPracticeCalibration(calibration, cup.roundIndex, receipt))
    throw new Error('Verified practice does not match the frozen calibration.')
}
function assertJob(job: PracticeProofJob, owner: string): void {
  if (job.id !== JOB_ID || job.kind !== 'cup-practice-proof' || job.schemaVersion !== 1 || job.ttl !== -1 || job.userId !== owner ||
      !isDigest(job.draftId) ||
      !Number.isSafeInteger(job.day) || !Number.isSafeInteger(job.issuedCount) ||
      job.issuedCount < 1 || job.issuedCount > MAX_PRACTICE_ISSUES_PER_DAY)
    throw new Error('Invalid stored practice proof job.')
  assertSession(job, owner)
  assertCalibration(job)
  assertSubmission(job)
  assertRetirement(job)
}

export function newPracticeProofJob(draftId: string, session: RaceProofSession, day: number, issuedCount: number,
  calibration?: MixedCupCalibration): PracticeProofJob {
  return { id: JOB_ID, kind: 'cup-practice-proof', schemaVersion: 1, ttl: -1, userId: session.userId, draftId, session, day, issuedCount,
    ...(calibration ? { calibration } : {}) }
}

interface PracticeCourseRow {
  readonly id: typeof COURSE_ID
  readonly kind: 'cup-practice-course'
  readonly ttl: -1
  readonly userId: string
  readonly sessionId: string
  readonly content: string
}
const RECOVERY_AUDIT_TTL_SECONDS = 90 * 24 * 60 * 60
interface PracticeRetirementAudit {
  readonly id: string
  readonly kind: 'cup-practice-retirement'
  readonly userId: string
  readonly draftId: string
  readonly sessionId: string
  readonly physicsVersion: string
  readonly retiredAt: number
  readonly ttl: number
}
type BatchBody = Extract<OperationInput, { operationType: 'Create' }>['resourceBody']
function batchBody(value: PracticeProofJob | PracticeCourseRow | PracticeCertificateDocument | PracticeRetirementAudit): BatchBody {
  return JSON.parse(JSON.stringify(value)) as BatchBody
}

async function writeIssuedJob(container: ReturnType<typeof cosmosContainer>, job: PracticeProofJob,
  content: string, etag?: string): Promise<boolean> {
  if (Buffer.byteLength(content, 'utf8') > MAX_CUP_COURSE_BYTES || digest(content) !== job.session.revision)
    throw new Error('Invalid frozen practice course.')
  const course: PracticeCourseRow = { id: COURSE_ID, kind: 'cup-practice-course', ttl: -1, userId: job.userId,
    sessionId: job.session.sessionId, content }
  // The issuance batch contains no input tape. Bound the serialized payload,
  // including JSON escaping, independently of the frozen-course byte limit.
  if (Buffer.byteLength(JSON.stringify(course), 'utf8') > 1_800_000) throw new Error('Frozen course storage budget exceeded.')
  const mutation = etag ? { operationType: 'Replace' as const, id: JOB_ID, ifMatch: etag, resourceBody: batchBody(job) }
    : { operationType: 'Create' as const, resourceBody: batchBody(job) }
  return writePracticeBatch(container, job.userId, [mutation, { operationType: 'Upsert', resourceBody: batchBody(course) }])
}

async function writePracticeBatch(container: ReturnType<typeof cosmosContainer>, userId: string, operations: OperationInput[]): Promise<boolean> {
  const response = await container.items.batch(operations, userId)
  const statuses = response.result?.map(item => item.statusCode) ?? []
  if (statuses.length === operations.length && statuses.every(isHttpSuccess)) return true
  if (statuses.some(status => status === HTTP_STATUS.conflict || status === HTTP_STATUS.preconditionFailed)) return false
  throw new Error('Practice proof transaction failed.')
}

async function writeCertifiedJob(container: ReturnType<typeof cosmosContainer>, job: PracticeProofJob, etag: string): Promise<boolean> {
  const certificate = certificateDocument(job)
  // The fenced terminal write and small durable certificate are atomic.
  return writePracticeBatch(container, job.userId, [
    { operationType: 'Replace', id: JOB_ID, ifMatch: etag, resourceBody: batchBody(job) },
    { operationType: 'Upsert', resourceBody: batchBody(certificate) },
  ])
}

async function writeRetiredJob(container: ReturnType<typeof cosmosContainer>, job: PracticeProofJob, etag: string): Promise<boolean> {
  const retiredAt = job.submission?.retiredAt
  if (retiredAt === undefined) throw new Error('Missing retirement timestamp.')
  const audit: PracticeRetirementAudit = { id: digest(JSON.stringify(['cup-practice-retirement', job.session.sessionId])),
    kind: 'cup-practice-retirement', userId: job.userId, draftId: job.draftId, sessionId: job.session.sessionId,
    physicsVersion: job.session.physicsVersion, retiredAt, ttl: RECOVERY_AUDIT_TTL_SECONDS }
  return writePracticeBatch(container, job.userId, [
    { operationType: 'Replace', id: JOB_ID, ifMatch: etag, resourceBody: batchBody(job) },
    { operationType: 'Create', resourceBody: batchBody(audit) },
  ])
}

export async function readPracticeProofCourse(config: ApiConfig, ref: PracticeProofRef, revision: string): Promise<string> {
  await requireAccountNotDeleting(config, ref.userId)
  const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players').item(COURSE_ID, ref.userId).read<PracticeCourseRow>())
  if (resource?.id !== COURSE_ID || resource.kind !== 'cup-practice-course' || resource.ttl !== -1 ||
      resource.userId !== ref.userId || resource.sessionId !== ref.sessionId ||
      typeof resource.content !== 'string' || Buffer.byteLength(resource.content, 'utf8') > MAX_CUP_COURSE_BYTES ||
      digest(resource.content) !== revision) throw new Error('Frozen practice course unavailable or changed.')
  return resource.content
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
        const { draftId, session, day, issuedCount, calibration, submission } = resource
        const job = newPracticeProofJob(draftId, session, day, issuedCount, calibration)
        return { job: submission ? { ...job, submission } : job, etag: resource._etag }
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },
    async write(job, etag, content) {
      await requireAccountNotDeleting(config, job.userId)
      assertJob(job, job.userId)
      if (Buffer.byteLength(JSON.stringify(job), 'utf8') > MAX_ITEM_BYTES) throw new Error('Practice proof item exceeds budget.')
      try {
        if (content !== undefined) return await writeIssuedJob(container, job, content, etag)
        if (job.submission?.receipt && etag) return await writeCertifiedJob(container, job, etag)
        if (job.submission?.retiredAt !== undefined && etag) return await writeRetiredJob(container, job, etag)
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

export type PracticeProofMutation = { readonly next?: PracticeProofJob; readonly result: PracticeProofJob; readonly content?: string }
export async function changePracticeProof(store: PracticeProofStore, userId: string,
  mutate: (job: PracticeProofJob | undefined) => PracticeProofMutation): Promise<PracticeProofJob> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await store.read(userId)
    const { next, result, content } = mutate(current?.job)
    if (!next || await store.write(next, current?.etag, content)) return result
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Practice proof changed. Retry.')
}
export function requirePracticeProof(job: PracticeProofJob | undefined, ref: PracticeProofRef): PracticeProofJob {
  if (job?.userId !== ref.userId || job.draftId !== ref.draftId || job.session.sessionId !== ref.sessionId)
    throw new HttpError(HTTP_STATUS.conflict, 'Practice proof session changed.')
  return job
}
export function practiceProofRef(job: PracticeProofJob): PracticeProofRef {
  return { userId: job.userId, draftId: job.draftId, sessionId: job.session.sessionId }
}
