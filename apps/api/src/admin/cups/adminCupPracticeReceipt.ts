import { HTTP_STATUS } from '../../http/httpStatus.js'
import { decodeCupPracticeRounds } from '../../../../../src/domain/race/cupPractice.js'
import { MIXED_CUP_SCORING } from '../../../../../src/domain/race/mixedCup.js'
import { cupSnapshotRevision } from '../../cups/historicalCupManifest.js'
import { snapshotFromDraft } from './adminCupPublicationPreview.js'
import type { CupDraft } from './adminCupDrafts.js'
import { prepareDraftCupCourses } from '../../cups/weeklyCupCourseStore.js'
import { digest, isDigest } from '../../tracks/trackBackup.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import { HttpError } from '../../http/http.js'

const partition = 'admin-cup-practice-v1'
interface PracticeIdentity {
  readonly draftId: string
  readonly revision: string
  readonly courseDigests: readonly string[]
}
interface PracticeReceipt extends PracticeIdentity {
  readonly id: string
  readonly userId: typeof partition
  readonly kind: 'admin-cup-practice-receipt'
  readonly schemaVersion: 1
  readonly recordedAt: number
  readonly roundTimesMs: readonly number[]
  readonly replayDigest: string
  readonly ttl: -1
}
function receiptId(identity: PracticeIdentity): string {
  return digest(JSON.stringify([1, identity.draftId, identity.revision, identity.courseDigests]))
}
async function practiceIdentity(draft: CupDraft): Promise<PracticeIdentity> {
  const snapshot = snapshotFromDraft(draft)
  const courses = await prepareDraftCupCourses(draft)
  return { draftId: draft.id, revision: cupSnapshotRevision(snapshot), courseDigests: courses.map(course => course.contentDigest) }
}
function sameDigests(value: unknown, expected: readonly string[]): boolean {
  return Array.isArray(value) && value.length === expected.length && expected.every((id, index) => id === value[index])
}
async function readReceipt(config: ApiConfig, identity: PracticeIdentity): Promise<PracticeReceipt | undefined> {
  const id = receiptId(identity)
  let row: PracticeReceipt | undefined
  try {
    const response = await withCosmosRetry(() => cosmosContainer(config, 'inbox').item(id, partition).read<PracticeReceipt>())
    if (response.statusCode === 404 && response.resource === undefined) return undefined
    row = response.resource
  } catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
  if (!row || row.id !== id || row.userId !== partition || row.kind !== 'admin-cup-practice-receipt' ||
      row.schemaVersion !== 1 || row.ttl !== -1 || row.draftId !== identity.draftId || row.revision !== identity.revision ||
      !sameDigests(row.courseDigests, identity.courseDigests) || !validTimes(row.roundTimesMs, identity.courseDigests.length) ||
      !Number.isSafeInteger(row.recordedAt) || row.recordedAt < 0 || !isDigest(row.replayDigest))
    throw new Error('Invalid stored Cup practice receipt.')
  return row
}
function validTimes(value: unknown, count: number): boolean {
  return Array.isArray(value) && value.length === count &&
    value.every(time => Number.isSafeInteger(time) && time >= 1 && time <= 3600000)
}
function summary(row: PracticeReceipt) {
  return { draftId: row.draftId, revision: row.revision, courseDigests: row.courseDigests,
    recordedAt: row.recordedAt, roundTimesMs: row.roundTimesMs, replayDigest: row.replayDigest }
}
export async function readCupPracticeReceipt(config: ApiConfig, draft: CupDraft) {
  if (draft.definition.scoring === MIXED_CUP_SCORING) return null
  const row = await readReceipt(config, await practiceIdentity(draft))
  return row ? summary(row) : null
}

/** Only call after owner authentication. This records client-reported
 * completion evidence, not a verified simulation or a ranking entitlement. */
export async function recordCupPracticeReceipt(config: ApiConfig, draft: CupDraft, body: Record<string, unknown>, now: number) {
  if (draft.definition.scoring === MIXED_CUP_SCORING)
    throw new HttpError(HTTP_STATUS.conflict, 'Mixed Cup practice requires server verification of each round.')
  const identity = await practiceIdentity(draft)
  if (body.revision !== identity.revision || !sameDigests(body.courseDigests, identity.courseDigests))
    throw new HttpError(HTTP_STATUS.conflict, 'Cup practice configuration changed.')
  const rounds = decodeCupPracticeRounds(body.rounds, snapshotFromDraft(draft))
  if (!rounds) throw new HttpError(HTTP_STATUS.badRequest, 'Complete all exact Cup rounds before recording practice.')
  const row: PracticeReceipt = { ...identity, id: receiptId(identity), userId: partition,
    kind: 'admin-cup-practice-receipt', schemaVersion: 1, ttl: -1, recordedAt: now,
    roundTimesMs: rounds.map(round => Math.round(round.replay.time * 1000)), replayDigest: digest(JSON.stringify(rounds)) }
  try { await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.create(row)) }
  catch (error) { if (!isConflictError(error)) throw error }
  const stored = await readReceipt(config, identity)
  if (!stored) throw new Error('Cup practice receipt was not committed.')
  return summary(stored)
}
