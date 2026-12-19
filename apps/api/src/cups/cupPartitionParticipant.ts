import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import type { CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import type { WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { digest } from '../tracks/trackBackup.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { createCupRepository, type CupRepository, type CupWrite } from './cupPartitionRepository.js'
import { commitPartitionedCupMutation, readPartitionedCupGate, type ObservedCupGate } from './cupPartitionSchedule.js'
import { decodeStoredCupManifest, type CupManifest } from './cupManifestRecord.js'
import { assertOrderedCupAttempt, type OrderedAttemptRef, type OrderedCupAttempt } from './cupOrderedAttempt.js'
import { assertCupProofJob, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'

const MAX_ATTEMPT_BYTES = 64_000
export const PARTITION_RETRIES = 5
export function cupConflict(message: string): never { throw new HttpError(HTTP_STATUS.conflict, message) }

export interface ParticipantDocument {
  readonly id: string
  readonly kind: 'official-cup-attempt'
  readonly userId: string
  readonly ttl: -1
  readonly row: OrderedCupAttempt
}
export interface ErasedParticipant {
  readonly id: string
  readonly kind: 'official-cup-erasure'
  readonly ttl: -1
}

export function participantId(ref: OrderedAttemptRef): string {
  if (!isPlayerId(ref.userId)) throw new Error('Invalid Cup participant.')
  return digest(JSON.stringify(['cup-participant-v1', ref.week, ref.userId]))
}

export async function requirePartitionGate(repository: CupRepository, week: number) {
  const gate = await readPartitionedCupGate(repository, week)
  if (!gate) return cupConflict('Cup selection unavailable.')
  return gate
}

export function requireOpenGate(gate: ObservedCupGate, now: number) {
  const { state, effectiveWindow } = gate.document
  if (!Number.isSafeInteger(now) || now < effectiveWindow.startsAt || now >= effectiveWindow.endsAt ||
      state.finalization || state.committed || state.advanceToken !== null) cupConflict('Official Cup is not active.')
}

export async function partitionSelectionWithReward(repository: CupRepository, gate: ObservedCupGate) {
  const observed = await repository.read<CupManifest>('manifest', gate.sessionToken)
  if (!observed) throw new Error('Missing partitioned Cup selection.')
  const manifest = decodeStoredCupManifest({ ...observed.document, _etag: observed.etag }, gate.document.state.week)
  if (manifest.revision !== gate.document.revision || manifest.admission === 'closed')
    cupConflict('Cup selection changed or closed.')
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision: manifest.revision, snapshot: manifest.snapshot,
    effectiveWindow: gate.document.effectiveWindow, calendarAdjusted: true,
    ...(manifest.displayTitle === undefined ? {} : { displayTitle: manifest.displayTitle }),
    ...(manifest.rewardOverride === undefined ? {} : { rewardOverride: manifest.rewardOverride }) }
  return { configuration, racerReward: manifest.racerReward }
}

export async function partitionSelection(repository: CupRepository, gate: ObservedCupGate): Promise<WeeklyCupConfiguration> {
  return (await partitionSelectionWithReward(repository, gate)).configuration
}

export async function readParticipant(repository: CupRepository, ref: OrderedAttemptRef, token: string) {
  const id = participantId(ref)
  const stored = await repository.read<ParticipantDocument | ErasedParticipant>(id, token)
  if (!stored) return
  const { document, etag } = stored
  if (document.kind === 'official-cup-erasure') throw new HttpError(HTTP_STATUS.gone, 'Cup participation was erased.')
  if (document.id !== id || document.kind !== 'official-cup-attempt' || document.userId !== ref.userId || document.ttl !== -1)
    throw new Error('Invalid Cup participant document.')
  assertOrderedCupAttempt(document.row, ref)
  return { row: document.row, etag }
}

export async function readPartitionProof(repository: CupRepository, ref: OrderedAttemptRef, id: string, token: string) {
  const stored = await repository.read<CupProofAdmissionJob>(id, token)
  if (!stored) return
  const job = stored.document
  assertCupProofJob(job, { userId: ref.userId, jobId: id })
  if (job.week !== ref.week) throw new Error('Cup proof partition differs from its identity.')
  return { job, etag: stored.etag }
}

export function participantWrite(row: OrderedCupAttempt, etag?: string): CupWrite {
  const ref = { week: row.attempt.week, userId: row.userId }
  assertOrderedCupAttempt(row, ref)
  const document: ParticipantDocument = { id: participantId(ref), kind: 'official-cup-attempt', userId: ref.userId, ttl: -1, row }
  if (Buffer.byteLength(JSON.stringify(document), 'utf8') > MAX_ATTEMPT_BYTES) throw new Error('Cup attempt exceeds storage budget.')
  return etag ? { kind: 'replace', document, etag } : { kind: 'create', document }
}

export interface ParticipantContext {
  readonly repository: CupRepository
  readonly gate: ObservedCupGate
  readonly participant: Awaited<ReturnType<typeof readParticipant>>
}

export async function observeParticipant(config: ApiConfig, ref: OrderedAttemptRef): Promise<ParticipantContext> {
  const repository = createCupRepository(config, ref.week)
  const gate = await requirePartitionGate(repository, ref.week)
  const participant = await readParticipant(repository, ref, gate.sessionToken)
  return { repository, gate, participant }
}

export function commitParticipant(context: ParticipantContext, state: CupLifecycle, writes: readonly CupWrite[]) {
  return commitPartitionedCupMutation(context.repository, context.gate, state, writes)
}
