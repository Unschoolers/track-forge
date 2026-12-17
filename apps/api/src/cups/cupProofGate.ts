import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { digest } from '../tracks/trackBackup.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { reserveCupProofWriter, resolveCupProofWriter, reapUnstartedCupWriters, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { sameCupProofReservation, type CupClosingIdentity } from '../../../../src/domain/race/cupProofReservation.js'
import { changeCupLifecycleChecked, readCupLifecycle } from './cupLifecycleStore.js'
import { changeCupProofVerification, cupProofReservation, readCupProofAdmission, type CupProofAdmissionJob, type CupProofJobRef } from './cupProofAdmissionStore.js'
import { readCupManifest, lockCupForResult } from './weeklyCupManifestStore.js'
import { requireLegacyCupCompetition } from './cupStorageLocation.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'

function conflict(message: string): never {
  throw new HttpError(HTTP_STATUS.conflict, message)
}

export function cupProofWriterToken(job: CupProofAdmissionJob): string {
  return digest(JSON.stringify(['official-cup-admission-v1', job.week, job.userId, job.id])).slice(0, 32)
}

export function matchingCupProofWriter(state: CupLifecycle, job: CupProofAdmissionJob): boolean {
  const writer = state.writers.find(item => item.token === cupProofWriterToken(job))
  if (!writer) return false
  if (!writer.proof || !sameCupProofReservation(writer.proof, cupProofReservation(job)))
    throw new Error('Cup proof reservation identity conflicts.')
  return true
}

async function requireJob(config: ApiConfig, ref: CupProofJobRef): Promise<CupProofAdmissionJob> {
  const job = await readCupProofAdmission(config, ref)
  if (!job) throw new Error('Durable Cup proof job is missing.')
  return job
}

async function sameJob(config: ApiConfig, original: CupProofAdmissionJob): Promise<CupProofAdmissionJob> {
  const job = await requireJob(config, { userId: original.userId, jobId: original.id })
  if (job.week !== original.week || !sameCupProofReservation(cupProofReservation(job), cupProofReservation(original)))
    throw new Error('Durable Cup proof job changed identity.')
  return job
}

async function admissionIdentity(config: ApiConfig, job: CupProofAdmissionJob, clock: () => number): Promise<CupClosingIdentity> {
  const proof = cupProofReservation(job)
  const manifest = await readCupManifest(config, job.week, 'current')
  if (!manifest || manifest.revision !== proof.revision || manifest.admission === 'closed')
    conflict('Cup revision changed or closed.')
  const selection = await withEffectiveCupWindow(config, { schemaVersion: 1, source: 'published',
    snapshot: manifest.snapshot, revision: manifest.revision })
  const window = selection.effectiveWindow ?? selection.snapshot
  const now = clock()
  if (job.receivedAt < window.startsAt || job.receivedAt >= window.endsAt ||
      now < job.receivedAt || now >= window.endsAt || await activeCupWeek(config, now) !== job.week)
    conflict('This Cup has ended or is not active.')
  await lockCupForResult(config, job.week, proof.revision, clock())
  return { week: job.week, revision: proof.revision, endsAt: window.endsAt }
}

async function reserveJob(config: ApiConfig, original: CupProofAdmissionJob, state: CupLifecycle, clock: () => number) {
  // Observe the lifecycle ETag first, then the durable job. A retry which raced
  // terminal projection and removal must not recreate the reservation.
  const job = await sameJob(config, original)
  if (job.resolution || matchingCupProofWriter(state, job)) return state
  requireLegacyCupCompetition(job.week)
  await requireAccountNotDeleting(config, job.userId)
  if (await cosmosPublicContentSafety(config).suspended(creatorSafetyKey(job.userId)))
    throw new HttpError(HTTP_STATUS.forbidden, 'Public publishing is suspended.')
  if (state.finalization || state.committed || state.advanceToken !== null) conflict('Cup admission is closed.')
  const identity = await admissionIdentity(config, job, clock)
  const now = clock()
  return reserveCupProofWriter(reapUnstartedCupWriters(state, now), cupProofWriterToken(job), cupProofReservation(job), identity, now)
}

/** A staged tape alone is never an acknowledgement of acceptance. A prior
 * exact reservation remains recoverable even when new admission is suspended. */
export async function admitStagedCupProof(config: ApiConfig, ref: CupProofJobRef, clock = Date.now): Promise<CupProofAdmissionJob> {
  await requireAccountNotDeleting(config, ref.userId)
  const original = await requireJob(config, ref)
  try {
    await changeCupLifecycleChecked(config, original.week, state => reserveJob(config, original, state, clock))
  } catch (error) {
    // An ambiguous CAS acknowledgement can have committed the reservation.
    // Only the exact durable identity, or a terminal job, proves success.
    const state = (await readCupLifecycle(config, original.week, 'current'))?.state
    const saved = await sameJob(config, original)
    if (saved.resolution || state && matchingCupProofWriter(state, saved)) return saved
    throw error
  }
  return sameJob(config, original)
}

/** Reload authority before verification/projection. The active calendar is
 * deliberately irrelevant to work already accepted under the exact gate. */
export async function requireAdmittedCupProof(config: ApiConfig, ref: CupProofJobRef): Promise<CupProofAdmissionJob> {
  const original = await requireJob(config, ref)
  const state = (await readCupLifecycle(config, original.week, 'current'))?.state
  const job = await sameJob(config, original)
  if (job.resolution) return job
  if (!state || !matchingCupProofWriter(state, job)) conflict('Cup proof was not admitted.')
  return job
}

/** Only a durable terminal rejection or projection acknowledgement can remove
 * the proof writer. A missing, pending or changed job never releases it. */
export async function releaseResolvedCupProof(config: ApiConfig, ref: CupProofJobRef): Promise<void> {
  const original = await requireJob(config, ref)
  await changeCupLifecycleChecked(config, original.week, async state => {
    const job = await sameJob(config, original)
    if (!job.resolution) conflict('Cup proof projection is still pending.')
    const next = resolveCupProofWriter(state, cupProofWriterToken(job), cupProofReservation(job))
    // A cancelled staged intent may have been observed by an admission CAS
    // which has not committed yet. Even absence of a writer must change the
    // observed ETag so that CAS cannot resurrect the cancelled reservation.
    return job.resolution.kind === 'cancelled' && next === state ? { ...state } : next
  })
}


/** A closed gate proves an unreserved tape can never be admitted. Do not
 * infer non-admission from a timeout or an infrastructure error. */
export async function cancelClosedStagedCupProof(config: ApiConfig, ref: CupProofJobRef): Promise<CupProofAdmissionJob | undefined> {
  const original = await requireJob(config, ref)
  const state = (await readCupLifecycle(config, original.week, 'current'))?.state
  if (!state) return
  const closure = state.finalization ?? state.committed?.plan.previous
  if (!closure || closure.revision !== cupProofReservation(original).revision || matchingCupProofWriter(state, original)) return
  const job = await changeCupProofVerification(config, ref, current => {
    if (current.verification) throw new Error('Unreserved closed Cup proof contains verification state.')
    return { resolution: { kind: 'cancelled' } }
  })
  if (job.resolution?.kind !== 'cancelled') return
  await releaseResolvedCupProof(config, ref)
  return job
}


/** Read-only acceptance check: a staged owner row is not a reservation. */
export async function hasCupProofReservation(config: ApiConfig, job: CupProofAdmissionJob): Promise<boolean> {
  const state = (await readCupLifecycle(config, job.week, 'current'))?.state
  return !!state && matchingCupProofWriter(state, job)
}
