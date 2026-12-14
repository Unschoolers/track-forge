import { randomBytes } from 'node:crypto'
import { releaseCupWriter, reserveCupWriter, type CupWritePurpose } from '../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from './config.js'
import { changeCupLifecycle } from './cupLifecycleStore.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError } from './cosmosErrors.js'
import { HttpError } from './httpError.js'

export type CupRecordWrite = <T>(operation: () => Promise<T>) => Promise<T>

/** Hold the competition's durable reservation across all result attempts.
 * An uncertain record mutation retains its reservation for explicit recovery.
 * Validation and definitive Cosmos conflicts are safe to release. */
async function withCupWriter<T>(config: ApiConfig, week: number, purpose: CupWritePurpose,
  operation: (write: CupRecordWrite) => Promise<T>): Promise<T> {
  const token = randomBytes(16).toString('hex')
  await changeCupLifecycle(config, week, state => reserveCupWriter(state, { token, week, purpose }))
  let unresolved = false
  const write: CupRecordWrite = async action => {
    try { return await action() }
    catch (error) {
      if (!isConflictError(error) && !isPreconditionFailedError(error) && !isNotFoundError(error) &&
          !(purpose === 'schedule' && error instanceof HttpError && error.status === 409)) unresolved = true
      throw error
    }
  }
  try {
    if (purpose === 'score' && await activeCupWeek(config, Date.now()) !== week) throw new HttpError(409, 'This weekly Cup has ended.')
    return await operation(write)
  } finally {
    if (!unresolved) await changeCupLifecycle(config, week, state => releaseCupWriter(state, token))
  }
}

export function withCupScoreWriter<T>(config: ApiConfig, week: number | undefined,
  operation: (write: CupRecordWrite) => Promise<T>): Promise<T> {
  return week === undefined ? operation(write => write()) : withCupWriter(config, week, 'score', operation)
}

export function withCupScheduleWriter<T>(config: ApiConfig, week: number,
  operation: (write: CupRecordWrite) => Promise<T>): Promise<T> {
  return withCupWriter(config, week, 'schedule', operation)
}
