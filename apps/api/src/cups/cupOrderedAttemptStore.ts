import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'
import { cupRoundProjectionId } from './cupRoundProjectionIdentity.js'
import { assertOrderedCupAttempt, orderedCupAttemptId, bindOrderedCupProof, applyOrderedCupOutcome,
  type OrderedAttemptRef, type OrderedCupAttempt } from './cupOrderedAttempt.js'
import { canonicalProof, cupProofJobId, newCupProofAdmission, readStoredProof, requireSameIntent,
  type CupProofAdmissionJob, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { admitStagedCupProof, requireAdmittedCupProof, releaseResolvedCupProof } from './cupProofGate.js'

type StoredAttempt = { readonly row: OrderedCupAttempt; readonly etag: string }
type BatchBody = Extract<OperationInput, { operationType: 'Create' }>['resourceBody']
const MAX_ATTEMPT_BYTES = 64_000
const MAX_BATCH_BYTES = 1_800_000
const MAX_CAS_ATTEMPTS = 5

function conflict(message: string): never { throw new HttpError(HTTP_STATUS.conflict, message) }
function body(value: OrderedCupAttempt | CupProofAdmissionJob): BatchBody {
  return JSON.parse(JSON.stringify(value)) as BatchBody
}

export async function readOrderedCupAttempt(config: ApiConfig, ref: OrderedAttemptRef): Promise<StoredAttempt | undefined> {
  const item = cosmosContainer(config, 'players').item(orderedCupAttemptId(ref.week), ref.userId)
  try {
    const response = await withCosmosRetry(() => item.read<OrderedCupAttempt & { _etag: string }>({ consistencyLevel: 'Strong' }))
    if (response.statusCode === HTTP_STATUS.notFound && response.resource === undefined) return
    const resource = response.resource
    if (!resource?._etag) throw new Error('Missing official Cup attempt or ETag.')
    assertOrderedCupAttempt(resource, ref)
    const { id, kind, schemaVersion, ttl, userId, attempt, issuedCount, receipts, session, pendingJobId, retired } = resource
    return { etag: resource._etag, row: { id, kind, schemaVersion, ttl, userId, attempt, issuedCount, receipts,
      ...(session ? { session } : {}), ...(pendingJobId === undefined ? {} : { pendingJobId }), ...(retired ? { retired } : {}) } }
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
}

function attemptOperation(row: OrderedCupAttempt, etag?: string): OperationInput {
  assertOrderedCupAttempt(row, { userId: row.userId, week: row.attempt.week })
  if (Buffer.byteLength(JSON.stringify(row), 'utf8') > MAX_ATTEMPT_BYTES) throw new Error('Cup attempt exceeds storage budget.')
  return etag ? { operationType: 'Replace', id: row.id, ifMatch: etag, resourceBody: body(row) }
    : { operationType: 'Create', resourceBody: body(row) }
}

async function writeBatch(config: ApiConfig, owner: string, operations: OperationInput[]): Promise<boolean> {
  if (Buffer.byteLength(JSON.stringify(operations), 'utf8') > MAX_BATCH_BYTES)
    throw new Error('Cup attempt transaction exceeds storage budget.')
  try {
    const response = await withCosmosRetry(() => cosmosContainer(config, 'players').items.batch(operations, owner))
    const statuses = response.result?.map(item => item.statusCode) ?? []
    if (statuses.length === operations.length && statuses.every(isHttpSuccess)) return true
    if (statuses.some(status => status === HTTP_STATUS.conflict || status === HTTP_STATUS.preconditionFailed)) return false
    throw new Error('Cup attempt transaction failed.')
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}

export async function changeOrderedCupAttempt(config: ApiConfig, ref: OrderedAttemptRef,
  change: (current: OrderedCupAttempt | undefined) => Promise<OrderedCupAttempt>): Promise<OrderedCupAttempt> {
  for (let retry = 0; retry < MAX_CAS_ATTEMPTS; retry++) {
    const previous = await readOrderedCupAttempt(config, ref)
    const next = await change(previous?.row)
    assertOrderedCupAttempt(next, ref)
    if (next === previous?.row) return next
    if (await writeBatch(config, ref.userId, [attemptOperation(next, previous?.etag)])) return next
  }
  return conflict('Cup attempt changed. Retry.')
}

interface RoundSubmission extends OrderedAttemptRef { readonly sessionId: string; readonly raw: string }

function requireAttempt(stored: StoredAttempt | undefined): StoredAttempt {
  if (!stored) conflict('Start an official Cup attempt first.')
  return stored
}

async function stageOrderedProof(config: ApiConfig, input: RoundSubmission, clock: () => number): Promise<CupProofJobRef> {
  const ref = { userId: input.userId, jobId: cupProofJobId(input.userId, input.sessionId) }
  for (let retry = 0; retry < MAX_CAS_ATTEMPTS; retry++) {
    const { row, etag } = requireAttempt(await readOrderedCupAttempt(config, input))
    if (row.retired) conflict('This Cup attempt was withdrawn.')
    const saved = (await readStoredProof(config, ref))?.job
    if (saved) {
      if (saved.week !== input.week || saved.session.setup.cup?.attemptId !== row.attempt.id)
        conflict('Cup proof belongs to a different attempt.')
      requireSameIntent(saved, { attempt: row.attempt, session: saved.session, receivedAt: saved.receivedAt, raw: input.raw },
        canonicalProof(saved.session, input.raw))
      if (row.pendingJobId === saved.id || saved.resolution || row.receipts.some(receipt => receipt.jobId === saved.id)) return ref
      conflict('Cup proof is not bound to this attempt.')
    }
    const session = row.session
    if (!session || session.sessionId !== input.sessionId) conflict('Cup round session changed.')
    const job = newCupProofAdmission({ attempt: row.attempt, session, raw: input.raw, receivedAt: clock() })
    const next = bindOrderedCupProof(row, job)
    if (await writeBatch(config, input.userId, [attemptOperation(next, etag), { operationType: 'Create', resourceBody: body(job) }]))
      return ref
  }
  return conflict('Cup round changed. Retry.')
}

/** The owner-partition attempt and exact tape become durable together before
 * the separate week-partition admission CAS. A lost response is retryable. */
export async function submitOrderedCupProof(config: ApiConfig, input: RoundSubmission, clock = Date.now): Promise<CupProofAdmissionJob> {
  await requireAccountNotDeleting(config, input.userId)
  const ref = await stageOrderedProof(config, input, clock)
  return admitStagedCupProof(config, ref, clock)
}

function intermediateResolution(job: CupProofAdmissionJob, row: OrderedCupAttempt): CupProofAdmissionJob | undefined {
  if (job.verification?.kind !== 'verified' || row.receipts.length === row.attempt.rounds.length) return
  return { ...job, resolution: { kind: 'projected', proofHash: job.verification.receipt.proofHash,
    projectionId: cupRoundProjectionId(row, job.id) } }
}

async function reconcileOrderedOutcome(config: ApiConfig, ref: CupProofJobRef,
  attempt: StoredAttempt): Promise<OrderedCupAttempt | undefined> {
  const { row, etag } = attempt
  // The retirement service owns cancellation and releases only after the board barrier.
  if (row.retired) return row
  const stored = await readStoredProof(config, ref)
  if (!stored) throw new Error('Admitted Cup proof disappeared.')
  const job = stored.job
  if (job.session.setup.cup?.attemptId !== row.attempt.id) conflict('Cup proof belongs to a different attempt.')
  if (row.pendingJobId !== job.id) {
    if (!job.resolution && !row.receipts.some(receipt => receipt.jobId === job.id)) conflict('Cup proof is not bound to this attempt.')
    if (job.resolution) await releaseResolvedCupProof(config, ref)
    return row
  }
  const next = applyOrderedCupOutcome(row, job)
  const resolved = intermediateResolution(job, next)
  const operations = [attemptOperation(next, etag)]
  if (resolved) operations.push({ operationType: 'Replace', id: job.id, ifMatch: stored.etag, resourceBody: body(resolved) })
  if (!await writeBatch(config, ref.userId, operations)) return undefined
  if (resolved || job.resolution) await releaseResolvedCupProof(config, ref)
  return next
}

/** Commit the ordered receipt and intermediate terminal evidence in one owner
 * transaction. The final round keeps its lifecycle reservation until official
 * leaderboard projection is durably acknowledged in the next checkpoint. */
export async function commitOrderedCupOutcome(config: ApiConfig, ref: CupProofJobRef): Promise<OrderedCupAttempt> {
  const admitted = await requireAdmittedCupProof(config, ref)
  const attemptRef = { userId: ref.userId, week: admitted.week }
  for (let retry = 0; retry < MAX_CAS_ATTEMPTS; retry++) {
    const attempt = requireAttempt(await readOrderedCupAttempt(config, attemptRef))
    const next = await reconcileOrderedOutcome(config, ref, attempt)
    if (next) return next
  }
  return conflict('Cup outcome changed. Retry.')
}
