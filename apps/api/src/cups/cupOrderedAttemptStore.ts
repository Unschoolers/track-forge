import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { authorityReadOptions } from '../infrastructure/cosmosAuthority.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { readCupLifecycle } from './cupLifecycleStore.js'
import { cupRoundProjectionId, finalCupProjectionId } from './cupRoundProjectionIdentity.js'
import { assertOrderedCupAttempt, orderedCupAttemptId, finishedAttemptIncludes, consumeCupRestart, MAX_OFFICIAL_CUP_SESSIONS, bindOrderedCupProof, applyOrderedCupOutcome,
  type OrderedAttemptRef, type OrderedCupAttempt } from './cupOrderedAttempt.js'
import { canonicalProof, cupProofJobId, newCupProofAdmission, readStoredProof, requireSameIntent,
  type CupProofAdmissionJob, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { admitStagedCupProof, requireAdmittedCupProof, releaseResolvedCupProof } from './cupProofGate.js'

type StoredAttempt = { readonly row: OrderedCupAttempt; readonly etag: string }
type BatchBody = Extract<OperationInput, { operationType: 'Create' }>['resourceBody']
const MAX_ATTEMPT_BYTES = 64_000
const MAX_CAS_ATTEMPTS = 5

function conflict(message: string): never { throw new HttpError(HTTP_STATUS.conflict, message) }
function body(value: OrderedCupAttempt | CupProofAdmissionJob): BatchBody {
  return JSON.parse(JSON.stringify(value)) as BatchBody
}

function roundFields(row: OrderedCupAttempt): Partial<OrderedCupAttempt> {
  const { restartsUsed, roundIssued, replacedSessionId, session, pendingJobId } = row
  return {
    ...(restartsUsed === undefined ? {} : { restartsUsed }),
    ...(roundIssued ? { roundIssued } : {}),
    ...(replacedSessionId ? { replacedSessionId } : {}),
    ...(session ? { session } : {}),
    ...(pendingJobId === undefined ? {} : { pendingJobId }),
  }
}

function lifecycleFields(row: OrderedCupAttempt): Partial<OrderedCupAttempt> {
  const { retired, retirementComplete, erasing, erasureComplete, completedAttemptIds, abandonedAttemptIds, abandoning } = row
  return {
    ...(retired ? { retired } : {}),
    ...(retirementComplete ? { retirementComplete } : {}),
    ...(erasing ? { erasing } : {}),
    ...(erasureComplete ? { erasureComplete } : {}),
    ...(completedAttemptIds ? { completedAttemptIds } : {}),
    ...(abandonedAttemptIds ? { abandonedAttemptIds } : {}),
    ...(abandoning ? { abandoning } : {}),
  }
}

function storedAttemptRow(row: OrderedCupAttempt): OrderedCupAttempt {
  const { id, kind, schemaVersion, ttl, userId, attempt, issuedCount, receipts } = row
  return { id, kind, schemaVersion, ttl, userId, attempt, issuedCount, receipts,
    ...roundFields(row), ...lifecycleFields(row) }
}

export async function readOrderedCupAttempt(config: ApiConfig, ref: OrderedAttemptRef): Promise<StoredAttempt | undefined> {
  const options = await authorityReadOptions(config, 'players', ref.userId)
  const item = cosmosContainer(config, 'players').item(orderedCupAttemptId(ref.week), ref.userId)
  try {
    const response = await withCosmosRetry(() => item.read<OrderedCupAttempt & { _etag: string }>({ ...options }))
    if (response.statusCode === HTTP_STATUS.notFound && response.resource === undefined) return
    const resource = response.resource
    if (!resource?._etag) throw new Error('Missing official Cup attempt or ETag.')
    assertOrderedCupAttempt(resource, ref)
    return { etag: resource._etag, row: storedAttemptRow(resource) }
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


export async function changeOrderedCupAttempt(config: ApiConfig, ref: OrderedAttemptRef,
  change: (current: OrderedCupAttempt | undefined) => Promise<OrderedCupAttempt>, createFence?: OperationInput): Promise<OrderedCupAttempt> {
  for (let retry = 0; retry < MAX_CAS_ATTEMPTS; retry++) {
    const previous = await readOrderedCupAttempt(config, ref)
    const next = await change(previous?.row)
    assertOrderedCupAttempt(next, ref)
    if (next === previous?.row) return next
    const operations = [attemptOperation(next, previous?.etag)]
    if (!previous && createFence) operations.unshift(createFence)
    if (await writePlayerOwnerBatch(config, ref.userId, operations)) return next
  }
  return conflict('Cup attempt changed. Retry.')
}

const ARCHIVE_KIND = 'official-cup-completed-attempt' as const
function archiveId(ref: OrderedAttemptRef, attemptId: string): string {
  return `${ARCHIVE_KIND}:${ref.week}:${attemptId}`
}

interface ArchivedAttempt {
  readonly id: string
  readonly userId: string
  readonly kind: typeof ARCHIVE_KIND
  readonly ttl: -1
  readonly row: OrderedCupAttempt
}

export async function readArchivedCupAttempt(config: ApiConfig, ref: OrderedAttemptRef, attemptId: string): Promise<OrderedCupAttempt | undefined> {
  const id = archiveId(ref, attemptId)
  const options = await authorityReadOptions(config, 'players', ref.userId)
  try {
    const { resource, statusCode } = await withCosmosRetry(() => cosmosContainer(config, 'players')
      .item(id, ref.userId).read<ArchivedAttempt>({ ...options }))
    if (!resource && statusCode === HTTP_STATUS.notFound) return
    if (!resource || resource.id !== id || resource.kind !== ARCHIVE_KIND || resource.userId !== ref.userId ||
        resource.row.attempt.id !== attemptId) throw new Error('Invalid archived Cup attempt.')
    assertOrderedCupAttempt(resource.row, ref)
    return resource.row
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
}

async function requireDrainedGeneration(config: ApiConfig, row: OrderedCupAttempt): Promise<void> {
  const state = (await readCupLifecycle(config, row.attempt.week, 'Strong'))?.state
  if (state?.writers.some(writer => writer.week === row.attempt.week && writer.proof?.userId === row.userId))
    conflict('Recover pending Cup proof reservations before restarting.')
}

async function requireCompletedGeneration(config: ApiConfig, row: OrderedCupAttempt): Promise<void> {
  const last = row.receipts.at(-1)
  if (row.pendingJobId || row.session || !last || row.receipts.length !== row.attempt.rounds.length)
    conflict('Complete the current Cup attempt before restarting.')
  const ref = { userId: row.userId, jobId: last.jobId }
  const final = (await readStoredProof(config, ref))?.job
  if (final?.resolution?.kind !== 'projected' || final.resolution.projectionId !== finalCupProjectionId(row) ||
      final.week !== row.attempt.week || final.session.setup.cup?.attemptId !== row.attempt.id)
    conflict('Finish publishing the current Cup result before restarting.')
  await releaseResolvedCupProof(config, ref)
}

async function requireRestartable(config: ApiConfig, row: OrderedCupAttempt): Promise<void> {
  if (row.retired) conflict('This Cup attempt was withdrawn.')
  if (row.issuedCount + row.attempt.rounds.length > MAX_OFFICIAL_CUP_SESSIONS)
    throw new HttpError(HTTP_STATUS.tooManyRequests, 'Weekly Cup session quota reached.')
  if (row.abandoning) {
    if (row.pendingJobId) {
      const job = (await readStoredProof(config, { userId: row.userId, jobId: row.pendingJobId }))?.job
      if (!job?.resolution) conflict('Finish abandoning the current Cup attempt before restarting.')
      // Also fences a stale admission CAS for a never-admitted cancelled tape.
      await releaseResolvedCupProof(config, { userId: row.userId, jobId: row.pendingJobId })
    }
  } else await requireCompletedGeneration(config, row)
  await requireDrainedGeneration(config, row)
}

function restartRow(previous: OrderedCupAttempt, next: OrderedCupAttempt, now: number): OrderedCupAttempt {
  if (next.issuedCount !== 0 || next.receipts.length !== 0 || next.session || next.pendingJobId || next.retired)
    throw new Error('Restart must begin with a fresh attempt.')
  if (next.attempt.revision !== previous.attempt.revision || next.attempt.physicsVersion !== previous.attempt.physicsVersion ||
      next.attempt.id === previous.attempt.id || finishedAttemptIncludes(previous, next.attempt.id) ||
      now < next.attempt.issuedAt || now >= next.attempt.endsAt)
    conflict('Cup restart authorization changed.')
  return { ...next, issuedCount: previous.issuedCount, restartsUsed: consumeCupRestart(previous),
    completedAttemptIds: [...(previous.completedAttemptIds ?? []), ...(previous.abandoning ? [] : [previous.attempt.id])],
    abandonedAttemptIds: [...(previous.abandonedAttemptIds ?? []), ...(previous.abandoning ? [previous.attempt.id] : [])] }
}

/** Archive the completed generation and replace the current slot in one
 * owner transaction. The expected ID makes retries of a restart idempotent. */
export async function restartCompletedCupAttempt(config: ApiConfig, ref: OrderedAttemptRef, expectedId: string,
  create: () => Promise<OrderedCupAttempt>, clock = Date.now): Promise<OrderedCupAttempt> {
  for (let retry = 0; retry < MAX_CAS_ATTEMPTS; retry++) {
    await requireAccountNotDeleting(config, ref.userId)
    const { row, etag } = requireAttempt(await readOrderedCupAttempt(config, ref))
    if (row.retired) conflict('This Cup attempt was withdrawn.')
    if (finishedAttemptIncludes(row, expectedId)) return row
    if (row.attempt.id !== expectedId) conflict('Cup attempt changed.')
    consumeCupRestart(row)
    await requireRestartable(config, row)
    const next = restartRow(row, await create(), clock())
    assertOrderedCupAttempt(next, ref)
    const operations = [attemptOperation(next, etag)]
    if (!row.abandoning) {
      const archive: ArchivedAttempt = { id: archiveId(ref, expectedId), userId: ref.userId, kind: ARCHIVE_KIND, ttl: -1, row }
      operations.push({ operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(archive)) })
    }
    if (await writePlayerOwnerBatch(config, ref.userId, operations)) return next
  }
  return conflict('Cup restart changed. Retry.')
}

interface RoundSubmission extends OrderedAttemptRef { readonly sessionId: string; readonly raw: string }

function requireAttempt(stored: StoredAttempt | undefined): StoredAttempt {
  if (!stored) conflict('Start an official Cup attempt first.')
  return stored
}

function requireExistingStagedProof(row: OrderedCupAttempt, saved: CupProofAdmissionJob, input: RoundSubmission): void {
  if (saved.week !== input.week || (saved.session.setup.cup?.attemptId !== row.attempt.id &&
      !(saved.resolution && finishedAttemptIncludes(row, saved.session.setup.cup?.attemptId))))
    conflict('Cup proof belongs to a different attempt.')
  requireSameIntent(saved, { attempt: row.attempt, session: saved.session, receivedAt: saved.receivedAt, raw: input.raw },
    canonicalProof(saved.session, input.raw))
  if (row.pendingJobId === saved.id || saved.resolution || row.receipts.some(receipt => receipt.jobId === saved.id)) return
  conflict('Cup proof is not bound to this attempt.')
}

async function stageOrderedProof(config: ApiConfig, input: RoundSubmission, clock: () => number): Promise<CupProofJobRef> {
  const ref = { userId: input.userId, jobId: cupProofJobId(input.userId, input.sessionId) }
  for (let retry = 0; retry < MAX_CAS_ATTEMPTS; retry++) {
    const { row, etag } = requireAttempt(await readOrderedCupAttempt(config, input))
    if (row.retired) conflict('This Cup attempt was withdrawn.')
    if (row.abandoning) conflict('This Cup attempt is being abandoned.')
    const saved = (await readStoredProof(config, ref))?.job
    if (saved) {
      requireExistingStagedProof(row, saved, input)
      return ref
    }
    const session = row.session
    if (!session || session.sessionId !== input.sessionId) conflict('Cup round session changed.')
    const job = newCupProofAdmission({ attempt: row.attempt, session, raw: input.raw, receivedAt: clock() })
    const next = bindOrderedCupProof(row, job)
    if (await writePlayerOwnerBatch(config, input.userId, [attemptOperation(next, etag), { operationType: 'Create', resourceBody: body(job) }]))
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
  if (row.retired || row.abandoning) return row
  const stored = await readStoredProof(config, ref)
  if (!stored) throw new Error('Admitted Cup proof disappeared.')
  const job = stored.job
  if (job.session.setup.cup?.attemptId !== row.attempt.id) {
    if (!job.resolution || !finishedAttemptIncludes(row, job.session.setup.cup?.attemptId))
      conflict('Cup proof belongs to a different attempt.')
    await releaseResolvedCupProof(config, ref)
    return row
  }
  if (row.pendingJobId !== job.id) {
    if (!job.resolution && !row.receipts.some(receipt => receipt.jobId === job.id)) conflict('Cup proof is not bound to this attempt.')
    if (job.resolution) await releaseResolvedCupProof(config, ref)
    return row
  }
  const next = applyOrderedCupOutcome(row, job)
  const resolved = intermediateResolution(job, next)
  const operations = [attemptOperation(next, etag)]
  if (resolved) operations.push({ operationType: 'Replace', id: job.id, ifMatch: stored.etag, resourceBody: body(resolved) })
  if (!await writePlayerOwnerBatch(config, ref.userId, operations)) return undefined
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
