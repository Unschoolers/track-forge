import { randomUUID } from 'node:crypto'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createCupRepository, type CupRepository } from './cupPartitionRepository.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { FIRST_PARTITIONED_CUP_WEEK } from './cupStorageLocation.js'

export const CUP_SCHEDULE_LOCK_ID = 'schedule-operation-v1'

interface ScheduleOperation {
  readonly action: 'publish' | 'fallback' | 'end-edit' | 'recover' | 'advance' | 'reschedule' | 'reset' | 'reward-edit' | 'season-publish'
  readonly week: number
}
export interface CupScheduleTail {
  readonly week: number
  readonly endsAt: number
}
interface ScheduleRecord {
  readonly id: typeof CUP_SCHEDULE_LOCK_ID
  readonly kind: 'cup-schedule-lock'
  readonly ttl: -1
  readonly tail?: CupScheduleTail
  readonly token?: string
  readonly action?: ScheduleOperation['action']
  readonly week?: number
  readonly startedAt?: number
}
export interface CupScheduleGuard {
  readonly tail?: CupScheduleTail
  setTail(tail: CupScheduleTail): void
}
export class CupScheduleBusyError extends HttpError {
  constructor() {
    super(HTTP_STATUS.conflict, 'Another Cup scheduling operation is in progress or needs recovery. Refresh the calendar.')
  }
}

function validTail(tail: CupScheduleTail): boolean {
  return isWeeklyCupId(tail.week) && tail.week >= FIRST_PARTITIONED_CUP_WEEK &&
    Number.isSafeInteger(tail.endsAt) && tail.endsAt > 0 && tail.endsAt <= (tail.week + 7) * 86_400_000
}

async function readSchedule(repository: CupRepository) {
  const previous = await repository.read<ScheduleRecord>(CUP_SCHEDULE_LOCK_ID)
  if (previous && (previous.document.kind !== 'cup-schedule-lock' || previous.document.ttl !== -1))
    throw new Error('Invalid Cup scheduling record.')
  const tail = previous?.document.tail
  if (tail && !validTail(tail)) throw new Error('Invalid committed Cup calendar tail.')
  return previous
}

/** Discovery hint only. Recheck the boundary under the same lock as owner publication. */
export async function readCupScheduleTail(config: ApiConfig): Promise<CupScheduleTail | undefined> {
  const record = await readSchedule(createCupRepository(config, FIRST_PARTITIONED_CUP_WEEK))
  return record?.document.tail
}

async function acquire(repository: CupRepository, operation: ScheduleOperation) {
  const previous = await readSchedule(repository)
  if (previous?.document.token !== undefined) throw new CupScheduleBusyError()
  const tail = previous?.document.tail
  const lock: ScheduleRecord = { ...operation, id: CUP_SCHEDULE_LOCK_ID, kind: 'cup-schedule-lock',
    token: randomUUID(), startedAt: Date.now(), ttl: -1, ...(tail ? { tail } : {}) }
  const write = previous ? { kind: 'replace' as const, document: lock, etag: previous.etag } :
    { kind: 'create' as const, document: lock }
  if (!await repository.commit([write])) throw new CupScheduleBusyError()
  return lock
}

async function release(repository: CupRepository, lock: ScheduleRecord, tail?: CupScheduleTail): Promise<void> {
  const observed = await repository.read<ScheduleRecord>(lock.id)
  if (!observed || observed.document.kind !== lock.kind || observed.document.token !== lock.token)
    throw new Error('Cup scheduling lock ownership changed.')
  const idle = { id: lock.id, kind: lock.kind, ttl: -1 as const, tail }
  const write = tail ? { kind: 'replace' as const, document: idle, etag: observed.etag } :
    { kind: 'delete' as const, id: lock.id, etag: observed.etag }
  if (!await repository.commit([write])) throw new Error('Cup scheduling lock release conflicted.')
}

/** Single durable mutex for dedicated scheduling only. No TTL or lease theft:
 * an ambiguous write must be reconciled by an operator before unlocking.
 * Validation errors before the first attempted live write release normally. */
export async function withCupScheduleLock<T>(config: ApiConfig, operation: ScheduleOperation,
  work: (beforeWrite: () => void, guard: CupScheduleGuard) => Promise<T>): Promise<T> {
  const repository = createCupRepository(config, FIRST_PARTITIONED_CUP_WEEK)
  const lock = await acquire(repository, operation)
  let tail = lock.tail
  const guard: CupScheduleGuard = { tail, setTail: next => {
    if (!validTail(next)) throw new Error('Invalid next Cup calendar tail.')
    tail = next
  } }
  let attempted = false
  let result: T
  try {
    result = await work(() => { attempted = true }, guard)
  } catch (error) {
    if (!attempted) await release(repository, lock, lock.tail)
    throw error
  }
  await release(repository, lock, tail)
  return result
}
