import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomBytes } from 'node:crypto'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { beginCupWriter, reapUnstartedCupWriters, releaseCupWriter, reserveCupWriter, type CupWritePurpose } from '../../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { changeCupLifecycle } from './cupLifecycleStore.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/httpError.js'

export type CupRecordWrite = <T>(operation: () => Promise<T>) => Promise<T>

/** Hold the competition's durable reservation across all result attempts.
 * An uncertain record mutation retains its reservation for explicit recovery.
 * Validation and definitive Cosmos conflicts are safe to release. */
async function withCupWriter<T>(config: ApiConfig, week: number, purpose: CupWritePurpose,
  operation: (write: CupRecordWrite) => Promise<T>, targetWeek = week): Promise<T> {
  const token = randomBytes(16).toString('hex')
  const reservedAt = Date.now()
  await changeCupLifecycle(config, week, state => reserveCupWriter(reapUnstartedCupWriters(state, reservedAt),
    { token, week: targetWeek, purpose, reservedAt }))
  let unresolved = false
  let started = false
  const write: CupRecordWrite = async action => {
    if (!started) {
      await changeCupLifecycle(config, week, state => beginCupWriter(state, token))
      started = true
    }
    try { return await action() }
    catch (error) {
      if (!isConflictError(error) && !isPreconditionFailedError(error) && !isNotFoundError(error) &&
          !(purpose === 'schedule' && error instanceof HttpError && error.status === 409)) unresolved = true
      throw error
    }
  }
  try {
    if (purpose === 'score' && await activeCupWeek(config, Date.now()) !== week) throw new HttpError(HTTP_STATUS.conflict, 'This weekly Cup has ended.')
    return await operation(write)
  } finally {
    if (!unresolved) await changeCupLifecycle(config, week, state => releaseCupWriter(state, token))
  }
}

export function withCupScoreWriter<T>(config: ApiConfig, week: number | undefined,
  operation: (write: CupRecordWrite) => Promise<T>): Promise<T> {
  return week === undefined ? operation(write => write()) : withCupWriter(config, week, 'score', operation)
}

function combineCupWrites(outer: CupRecordWrite, inner: CupRecordWrite): CupRecordWrite {
  return action => outer(() => inner(action))
}

export function withCupScheduleWriter<T>(config: ApiConfig, week: number,
  operation: (write: CupRecordWrite) => Promise<T>): Promise<T> {
  // The predecessor's CAS also fences changes to the successor before activation.
  if (!isWeeklyCupId(week - 7)) return withCupWriter(config, week, 'schedule', operation)
  return withCupWriter(config, week - 7, 'schedule', outer =>
    withCupWriter(config, week, 'schedule', inner => operation(combineCupWrites(outer, inner))), week)
}


/** The active verified week already has its immutable manifest. Fence calendar
 * edits at that week's own admission gate, not the already-closed predecessor. */
export function withVerifiedCalendarWriter<T>(config: ApiConfig, week: number,
  operation: (write: CupRecordWrite) => Promise<T>): Promise<T> {
  return withCupWriter(config, week, 'schedule', operation)
}
