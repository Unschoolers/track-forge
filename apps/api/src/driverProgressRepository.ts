import type { ApiConfig } from './config.js'
import { changeProgress, readProgress } from './repository.js'
import { emptyDriverProgress, issueDriverRace, finishDriverRace, driverReceipt, type DriverRaceSetup, type DriverFinish, type DriverRaceTicket, type DriverReceipt } from './driverProgress.js'
import { HttpError } from './http.js'

/** The authenticated online handler owns course/setup validation. The existing
 * ETag-protected progress update atomically persists a one-use authorization. */
export async function authorizeDriverRace(config: ApiConfig, userId: string, setup: DriverRaceSetup, now: number): Promise<DriverRaceTicket> {
  const current = await changeProgress(config, userId, player => ({
    ...player, driverProgress: issueDriverRace(player.driverProgress ?? emptyDriverProgress(), setup, now),
  }), undefined, now)
  const ticket = current.driverProgress?.active
  if (!ticket) throw new Error('Driver race authorization not stored.')
  return ticket
}

/** Never enqueue this mutation for offline replay. Only an authenticated
 * finish request may consume the currently active authorization. */
export async function recordDriverFinish(config: ApiConfig, userId: string, raceId: string, finish: DriverFinish, now: number): Promise<DriverReceipt> {
  const current = await changeProgress(config, userId, player => ({
    ...player, driverProgress: finishDriverRace(player.driverProgress ?? emptyDriverProgress(), raceId, finish, now),
  }), undefined, now)
  const receipt = current.driverProgress && driverReceipt(current.driverProgress, raceId)
  if (!receipt) throw new Error('Driver XP receipt not stored.')
  return receipt
}

/** Read-only reconciliation after an ambiguous response, never a new award. */
export async function readDriverReceipt(config: ApiConfig, userId: string, raceId: string): Promise<DriverReceipt> {
  const progress = (await readProgress(config, userId))?.driverProgress
  const receipt = progress && driverReceipt(progress, raceId)
  if (!receipt) throw new HttpError(404, 'XP receipt not found.')
  return receipt
}
