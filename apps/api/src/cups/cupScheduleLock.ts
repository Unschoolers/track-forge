import { randomUUID } from 'node:crypto'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createCupRepository, type CupRepository } from './cupPartitionRepository.js'
import { FIRST_PARTITIONED_CUP_WEEK } from './cupStorageLocation.js'

export const CUP_SCHEDULE_LOCK_ID = 'schedule-operation-v1'

interface ScheduleOperation {
  readonly action: 'publish' | 'end-edit' | 'recover' | 'advance'
  readonly week: number
}
interface ScheduleLock extends ScheduleOperation {
  readonly id: typeof CUP_SCHEDULE_LOCK_ID
  readonly kind: 'cup-schedule-lock'
  readonly token: string
  readonly startedAt: number
  readonly ttl: -1
}
export class CupScheduleBusyError extends HttpError {
  constructor() {
    super(HTTP_STATUS.conflict, 'Another Cup scheduling operation is in progress or needs recovery. Refresh the calendar.')
  }
}

async function release(repository: CupRepository, lock: ScheduleLock): Promise<void> {
  const observed = await repository.read<ScheduleLock>(lock.id)
  if (!observed || observed.document.kind !== lock.kind || observed.document.token !== lock.token)
    throw new Error('Cup scheduling lock ownership changed.')
  if (!await repository.commit([{ kind: 'delete', id: lock.id, etag: observed.etag }]))
    throw new Error('Cup scheduling lock release conflicted.')
}

/** Single durable mutex for dedicated scheduling only. No TTL or lease theft:
 * an ambiguous write must be reconciled by an operator before unlocking.
 * Validation errors before the first attempted live write release normally. */
export async function withCupScheduleLock<T>(config: ApiConfig, operation: ScheduleOperation,
  work: (beforeWrite: () => void) => Promise<T>): Promise<T> {
  const repository = createCupRepository(config, FIRST_PARTITIONED_CUP_WEEK)
  const lock: ScheduleLock = { ...operation, id: CUP_SCHEDULE_LOCK_ID, kind: 'cup-schedule-lock',
    token: randomUUID(), startedAt: Date.now(), ttl: -1 }
  if (!await repository.commit([{ kind: 'create', document: lock }])) throw new CupScheduleBusyError()
  let attempted = false
  let result: T
  try {
    result = await work(() => { attempted = true })
  } catch (error) {
    if (!attempted) await release(repository, lock)
    throw error
  }
  await release(repository, lock)
  return result
}
