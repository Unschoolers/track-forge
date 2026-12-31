import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { decodeRaceProof, raceProofHash, validReplayDriftPoints, type RaceProofSession } from '../verification/replayVerification.js'
import { MAX_REPLAY_BYTES, REPLAY_VERSION, sameCupPlayerTuning, validSetup } from '../verification/replayContract.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { decodeCupProofReservation, type CupProofReservation } from '../../../../src/domain/race/cupProofReservation.js'
import { cupRoundAuthorization, type CupAttempt } from './cupAttempt.js'

import { validCupProofVerification, type CupProofVerification } from './cupProofVerification.js'

const MAX_JOB_BYTES = 1_200_000
const KIND = 'official-cup-proof' as const

export interface CupProofJobRef {
  readonly userId: string
  readonly jobId: string
}

export type CupProofResolution =
  | { readonly kind: 'rejected' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'projected'; readonly proofHash: string; readonly projectionId: string }

/** A staged proof is NOT yet accepted. The exact lifecycle reservation is the
 * acceptance authority; the public processor must write terminal resolution
 * only after definitive rejection or durable receipt/score projection. */
export interface CupProofAdmissionJob {
  readonly id: string
  readonly kind: typeof KIND
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly userId: string
  readonly week: number
  readonly session: RaceProofSession
  readonly receivedAt: number
  readonly raw: string
  readonly fingerprint: string
  readonly tapePruned?: true
  readonly verification?: CupProofVerification
  readonly resolution?: CupProofResolution
}

export function cupProofJobId(userId: string, sessionId: string): string {
  return digest(JSON.stringify([KIND, userId, sessionId]))
}

export function cupProofReservation(job: CupProofAdmissionJob): CupProofReservation {
  const proof = decodeCupProofReservation({ userId: job.userId, jobId: job.id, revision: job.session.setup.cup?.revision,
    fingerprint: job.fingerprint, receivedAt: job.receivedAt })
  if (!proof) throw new Error('Invalid Cup proof admission identity.')
  return proof
}

function validResolution(value: CupProofResolution | undefined): boolean {
  if (value === undefined) return true
  return !!value && (value.kind === 'rejected' || value.kind === 'cancelled' || value.kind === 'projected' &&
    isDigest(value.proofHash) && isDigest(value.projectionId))
}

function validSession(session: RaceProofSession, receivedAt: number, userId: string): boolean {
  return !!session?.setup?.cup && session.userId === userId && validSetup(session.setup) &&
    /^[a-f0-9-]{36}$/.test(session.sessionId) && isDigest(session.trackId) &&
    isDigest(session.revision) && isDigest(session.physicsVersion) &&
    Number.isSafeInteger(session.issuedAt) && session.issuedAt >= 0 &&
    session.expiresAt === session.issuedAt + 15 * 60_000 &&
    Number.isSafeInteger(receivedAt) && receivedAt >= session.issuedAt && receivedAt < session.expiresAt
}

export function assertCupProofJob(job: CupProofAdmissionJob, ref: CupProofJobRef): void {
  if (job.id !== ref.jobId || job.userId !== ref.userId || job.kind !== KIND ||
      job.schemaVersion !== 1 || job.ttl !== -1 || !isWeeklyCupId(job.week) ||
      !validSession(job.session, job.receivedAt, ref.userId) ||
      job.id !== cupProofJobId(ref.userId, job.session.sessionId) || !validResolution(job.resolution))
    throw new Error('Invalid stored Cup proof admission job.')
  if (!validStoredTape(job)) throw new Error('Invalid stored Cup proof tape.')
  cupProofReservation(job)
  assertVerification(job)
}

function validStoredTape(job: CupProofAdmissionJob): boolean {
  if (!isDigest(job.fingerprint)) return false
  if (job.tapePruned !== undefined)
    return job.tapePruned === true && usesCupPartition(job.week) && !!job.resolution && job.raw === ''
  return typeof job.raw === 'string' && Buffer.byteLength(job.raw, 'utf8') <= MAX_REPLAY_BYTES &&
    digest(job.raw) === job.fingerprint
}

function assertVerification(job: CupProofAdmissionJob): void {
  const { verification, resolution } = job
  if (!validCupProofVerification(verification)) throw new Error('Invalid Cup proof verification state.')
  if (verification?.kind === 'verified' && !validReplayDriftPoints(verification.receipt.driftPoints, job.session.setup.cup?.driftSeconds))
    throw new Error('Invalid Cup proof result discipline.')
  if (!resolution) return
  if (resolution.kind === 'projected') {
    if (verification?.kind !== 'verified' || resolution.proofHash !== verification.receipt.proofHash)
      throw new Error('Projection does not match the verified Cup receipt.')
  } else if (verification) {
    throw new Error('Terminal unprojected proof retains an active verification state.')
  }
}

type StoredProofJob = { readonly job: CupProofAdmissionJob; readonly etag: string }

export async function readCupProofAdmission(config: ApiConfig, ref: CupProofJobRef): Promise<CupProofAdmissionJob | undefined> {
  return (await readStoredProof(config, ref))?.job
}

export async function readStoredProof(config: ApiConfig, ref: CupProofJobRef): Promise<StoredProofJob | undefined> {
  if (!isPlayerId(ref.userId) || !isDigest(ref.jobId)) throw new Error('Invalid Cup proof job address.')
  try {
    const response = await readCurrentPartitionItem<CupProofAdmissionJob & { _etag: string }>(cosmosContainer(config, 'players'), 'userId', ref.userId, ref.jobId)
    if (response.statusCode === 404 && response.resource === undefined) return
    const job = response.resource
    if (!job?._etag) throw new Error('Missing Cup proof job resource or ETag.')
    assertCupProofJob(job, ref)
    const { id, kind, schemaVersion, ttl, userId, week, session, receivedAt, raw, fingerprint, verification, resolution } = job
    return { etag: job._etag, job: { id, kind, schemaVersion, ttl, userId, week, session, receivedAt, raw, fingerprint,
      ...(verification ? { verification } : {}), ...(resolution ? { resolution } : {}) } }
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
}

export interface StageProof {
  readonly attempt: CupAttempt
  readonly session: RaceProofSession
  readonly raw: string
  readonly receivedAt: number
}

export function canonicalProof(session: RaceProofSession, raw: string) {
  try {
    const { controls } = decodeRaceProof(session.sessionId, raw)
    return JSON.stringify({ version: REPLAY_VERSION, sessionId: session.sessionId, controls })
  } catch {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup replay controls.')
  }
}

function matchesAuthorizedRound(authorization: ReturnType<typeof cupRoundAuthorization>, session: RaceProofSession,
  context: NonNullable<RaceProofSession['setup']['cup']>): boolean {
  const expected = authorization.race
  return Boolean(expected.cup && session.trackId === authorization.trackId && session.revision === authorization.revision &&
    session.setup.car === expected.car && session.setup.laps === expected.laps &&
    sameCupPlayerTuning(session.setup.playerTuning, expected.playerTuning) &&
    context.attemptId === expected.cup.attemptId && context.revision === expected.cup.revision &&
    context.lighting === expected.cup.lighting && context.weather === expected.cup.weather &&
    context.driftSeconds === expected.cup.driftSeconds)
}

function authorizeSession({ attempt, session, receivedAt }: StageProof): void {
  const context = session.setup.cup
  if (!context || !validSession(session, receivedAt, attempt.userId) || session.issuedAt < attempt.issuedAt)
    throw new Error('Invalid official Cup session.')
  const authorization = cupRoundAuthorization(attempt, { userId: session.userId, roundIndex: context.roundIndex,
    activeWeek: attempt.week, activeRevision: attempt.revision, physicsVersion: session.physicsVersion, now: receivedAt })
  if (!matchesAuthorizedRound(authorization, session, context)) throw new Error('Session differs from the official Cup attempt.')
}

export function requireSameIntent(saved: CupProofAdmissionJob, input: StageProof, raw: string): CupProofAdmissionJob {
  const session = input.session
  const { controls } = decodeRaceProof(session.sessionId, raw)
  if (saved.week !== input.attempt.week || saved.fingerprint !== digest(raw) ||
      saved.session.issuedAt !== session.issuedAt || saved.session.expiresAt !== session.expiresAt ||
      raceProofHash(saved.session, controls) !== raceProofHash(session, controls))
    throw new HttpError(HTTP_STATUS.conflict, 'Cup proof session already has a different submission.')
  return saved
}

/** Build a bounded intent for same-partition transactional staging. */
export function newCupProofAdmission(input: StageProof): CupProofAdmissionJob {
  const { session, receivedAt, attempt } = input
  const raw = canonicalProof(session, input.raw)
  const ref = { userId: session.userId, jobId: cupProofJobId(session.userId, session.sessionId) }
  authorizeSession(input)
  const job: CupProofAdmissionJob = { id: ref.jobId, kind: KIND, schemaVersion: 1, ttl: -1,
    userId: ref.userId, week: attempt.week, session, receivedAt, raw, fingerprint: digest(raw) }
  assertCupProofJob(job, ref)
  if (Buffer.byteLength(JSON.stringify(job), 'utf8') > MAX_JOB_BYTES) throw new Error('Cup proof item exceeds storage budget.')
  return job
}

/** Internal only: attempt and session must be resolved from server-owned issuance,
 * not deserialized from a public request. First receipt time and tape win. */
export async function stageCupProofAdmission(config: ApiConfig, input: StageProof): Promise<CupProofAdmissionJob> {
  const { session } = input
  await requireAccountNotDeleting(config, session.userId)
  const raw = canonicalProof(session, input.raw)
  const ref = { userId: session.userId, jobId: cupProofJobId(session.userId, session.sessionId) }
  const previous = await readCupProofAdmission(config, ref)
  if (previous) return requireSameIntent(previous, input, raw)
  const job = newCupProofAdmission(input)
  try {
    await withCosmosRetry(() => cosmosContainer(config, 'players').items.create(job))
    return job
  } catch (error) {
    const saved = await readCupProofAdmission(config, ref)
    if (saved) return requireSameIntent(saved, input, raw)
    throw error
  }
}

/** The mutation can replace processing state, never immutable admission facts.
 * Each retry reads the current ETag. A terminal job cannot be reopened. */
type VerificationChange = Pick<CupProofAdmissionJob, 'verification' | 'resolution'>
export async function changeCupProofVerification(config: ApiConfig, ref: CupProofJobRef,
  change: (job: CupProofAdmissionJob) => VerificationChange | undefined): Promise<CupProofAdmissionJob> {
  const container = cosmosContainer(config, 'players')
  for (let attempt = 0; attempt < 5; attempt++) {
    const stored = await readStoredProof(config, ref)
    if (!stored) throw new Error('Durable Cup proof job is missing.')
    if (stored.job.resolution) return stored.job
    const update = change(stored.job)
    if (!update) return stored.job
    const { verification: _verification, resolution: _resolution, ...immutable } = stored.job
    const next = { ...immutable, ...update }
    assertCupProofJob(next, ref)
    if (Buffer.byteLength(JSON.stringify(next), 'utf8') > MAX_JOB_BYTES) throw new Error('Cup proof item exceeds storage budget.')
    try {
      await withCosmosRetry(() => container.item(ref.jobId, ref.userId).replace(next,
        { accessCondition: { type: 'IfMatch', condition: stored.etag } }))
      return next
    } catch (error) {
      if (!isPreconditionFailedError(error)) throw error
    }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Cup proof changed. Retry.')
}


/** A pending final verified proof is a same-partition write authority. The
 * conditional patch fails when cancellation, resolution or erasure wins. */
export async function pendingCupProofFence(config: ApiConfig, ref: CupProofJobRef, week: number): Promise<OperationInput> {
  const stored = await readStoredProof(config, ref)
  if (!stored || stored.job.week !== week || stored.job.resolution || stored.job.verification?.kind !== 'verified')
    throw new HttpError(HTTP_STATUS.conflict, 'Cup proof no longer authorizes projection.')
  return { operationType: 'Patch', id: ref.jobId, ifMatch: stored.etag, resourceBody: {
    condition: `FROM c WHERE c._etag = ${JSON.stringify(stored.etag)} AND NOT IS_DEFINED(c.resolution) AND c.verification.kind = "verified"`,
    operations: [{ op: 'set', path: '/verification', value: JSON.parse(JSON.stringify(stored.job.verification)) }],
  } }
}
