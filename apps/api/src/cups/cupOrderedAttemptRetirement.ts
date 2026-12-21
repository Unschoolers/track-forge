import { requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { isDigest } from '../tracks/trackBackup.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { changeOrderedCupAttempt, readOrderedCupAttempt } from './cupOrderedAttemptStore.js'
import { MAX_OFFICIAL_CUP_SESSIONS } from './cupAttemptLimits.js'
import { finishedAttemptIncludes, type OrderedAttemptRef, type OrderedCupAttempt } from './cupOrderedAttempt.js'
import { changeCupProofVerification, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { releaseResolvedCupProof } from './cupProofGate.js'
import { retireVerifiedCupScore } from './cupVerifiedScoreRetirement.js'

async function requireRetirableManifest(config: ApiConfig, row: OrderedCupAttempt): Promise<void> {
  const manifest = await readCupManifest(config, row.attempt.week, 'current')
  if (!manifest || !isVerifiedCup(manifest.snapshot) || manifest.revision !== row.attempt.revision)
    throw new Error('Cannot retire an attempt outside its verified Cup revision.')
}

async function cancelAttemptProof(config: ApiConfig, row: OrderedCupAttempt, ref: CupProofJobRef): Promise<void> {
  const saved = await changeCupProofVerification(config, ref, current => {
    if (current.week !== row.attempt.week || current.session.setup.cup?.attemptId !== row.attempt.id ||
        current.session.setup.cup.revision !== row.attempt.revision)
      throw new Error('Cup retirement proof belongs to another attempt.')
    return { resolution: { kind: 'cancelled' } }
  })
  // Older generations were fully resolved before restart. Never cancel an
  // unresolved job from an unrelated generation.
  const context = saved.session.setup.cup
  const knownAttempt = context?.attemptId === row.attempt.id || finishedAttemptIncludes(row, context?.attemptId)
  if (saved.week !== row.attempt.week || !knownAttempt ||
      context?.revision !== row.attempt.revision || !saved.resolution)
    throw new Error('Cup retirement proof identity or resolution conflicts.')
  await releaseResolvedCupProof(config, ref)
}

/** Retryable internal withdrawal. First block further owner-partition staging
 * using its ETag. Then establish the board barrier before removing any
 * accepted proof reservations. Retain exact job references for recovery.
 * Account erasure must not delete these rows until this operation completes. */
export async function retireOfficialCupAttempt(config: ApiConfig, ref: OrderedAttemptRef): Promise<OrderedCupAttempt | undefined> {
  const observed = (await readOrderedCupAttempt(config, ref))?.row
  if (!observed || observed.retirementComplete) return observed
  await requireRetirableManifest(config, observed)
  const retired = await changeOrderedCupAttempt(config, ref, async current => {
    if (!current || current.attempt.id !== observed.attempt.id || current.attempt.revision !== observed.attempt.revision)
      throw new Error('Cup attempt changed during retirement.')
    return current.retired ? current : { ...current, retired: true }
  })
  await retireVerifiedCupScore(config, retired.userId, retired.attempt.week, retired.attempt.revision)
  const jobs = new Set(retired.receipts.map(entry => entry.jobId))
  if (retired.pendingJobId) jobs.add(retired.pendingJobId)
  for (const jobId of jobs) await cancelAttemptProof(config, retired, { userId: retired.userId, jobId })
  return changeOrderedCupAttempt(config, ref, async current => {
    if (!current?.retired || current.attempt.id !== retired.attempt.id)
      throw new Error('Cup retirement changed before completion.')
    return current.retirementComplete ? current : { ...current, retirementComplete: true }
  })
}


/** A rejected round can have cleared its attempt slot before a lost release
 * acknowledgement. Discover every bounded owner proof, not only receipts. */
export async function drainCupAttemptProofs(config: ApiConfig, row: OrderedCupAttempt): Promise<void> {
  const players = cosmosContainer(config, 'players')
  const sessionToken = await requirePartitionSession(players, 'userId', row.userId)
  const result = await withCosmosRetry(() => players.items.query<string>({
    query: `SELECT TOP ${MAX_OFFICIAL_CUP_SESSIONS + 1} VALUE c.id FROM c WHERE c.userId = @user AND c.kind = @kind AND c.week = @week`,
    parameters: [{ name: '@user', value: row.userId }, { name: '@kind', value: 'official-cup-proof' },
      { name: '@week', value: row.attempt.week }],
  }, { partitionKey: row.userId, sessionToken }).fetchAll())
  if (result.resources.length > MAX_OFFICIAL_CUP_SESSIONS || result.resources.some(id => !isDigest(id)))
    throw new Error('Invalid official Cup proof inventory during attempt drain.')
  for (const jobId of result.resources) await cancelAttemptProof(config, row, { userId: row.userId, jobId })
}

/** The deletion sweep must also process already-withdrawn attempts. The owner
 * erasure flag fences reward writes before the board entitlement is removed. */
export async function eraseOfficialCupAttempt(config: ApiConfig, ref: OrderedAttemptRef): Promise<OrderedCupAttempt | undefined> {
  const observed = (await readOrderedCupAttempt(config, ref))?.row
  if (!observed || observed.erasureComplete) return observed
  await requireRetirableManifest(config, observed)
  await changeOrderedCupAttempt(config, ref, async current => {
    if (!current || current.attempt.id !== observed.attempt.id) throw new Error('Cup attempt changed during erasure.')
    return current.erasing ? current : { ...current, retired: true, erasing: true }
  })
  const retired = await retireOfficialCupAttempt(config, ref)
  if (!retired?.retirementComplete || !retired.erasing) throw new Error('Cup erasure retirement is incomplete.')
  await retireVerifiedCupScore(config, retired.userId, retired.attempt.week, retired.attempt.revision, true)
  await drainCupAttemptProofs(config, retired)
  return changeOrderedCupAttempt(config, ref, async current => {
    if (!current?.erasing || !current.retirementComplete || current.attempt.id !== retired.attempt.id)
      throw new Error('Cup erasure changed before completion.')
    return current.erasureComplete ? current : { ...current, erasureComplete: true }
  })
}


/** Explicitly discard an incomplete generation, not its existing personal
 * best. Persist the intent first so a concurrent outcome CAS cannot complete
 * the generation after abandonment won. An accepted job is cancelled only
 * here on the owner's explicit request, never on timeout or verifier failure. */
export async function abandonOfficialCupAttempt(config: ApiConfig, ref: OrderedAttemptRef, expectedId: string): Promise<OrderedCupAttempt> {
  await requireAccountNotDeleting(config, ref.userId)
  const row = await changeOrderedCupAttempt(config, ref, async current => {
    if (!current || current.retired) throw new HttpError(HTTP_STATUS.conflict, 'Cup attempt is unavailable.')
    if (finishedAttemptIncludes(current, expectedId)) return current
    if (current.attempt.id !== expectedId || current.receipts.length === current.attempt.rounds.length)
      throw new HttpError(HTTP_STATUS.conflict, 'Complete or restart the current Cup result instead.')
    if (current.abandoning || (!current.session && !current.roundIssued && current.receipts.length === 0)) return current
    return { ...current, abandoning: true }
  })
  if (row.abandoning && row.attempt.id === expectedId) await drainCupAttemptProofs(config, row)
  return row
}
