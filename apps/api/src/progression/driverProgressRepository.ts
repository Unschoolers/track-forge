import { recordTuningUsage } from '../../../../src/domain/race/tuningAnalytics.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomInt } from 'node:crypto'
import { addRandomCans, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { driverLevel, driverLevelRewardCans, isDriverRewardLevel } from '../../../../src/domain/progression/driverXp.js'
import type { CarId } from '../../../../src/domain/carId.js'
import { resolveFeaturedPaintCar } from '../cups/featuredPaintResolution.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import type { PlayerProgress } from './progress.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { changeProgress, changeProgressWithReceipt, readPaintTransaction, readProgress } from './repository.js'
import { emptyDriverProgress, issueDriverRace, finishDriverRace, driverReceipt, type DriverRaceSetup, type DriverFinish, type DriverRaceTicket, type DriverReceipt } from './driverProgress.js'
import { HttpError } from '../http/http.js'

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

/** A retry may return a matching committed receipt; only the active ticket can grant XP. */
export async function recordDriverFinish(config: ApiConfig, userId: string, raceId: string, finish: DriverFinish, now: number): Promise<DriverReceipt> {
  const current = await changeProgress(config, userId, player => {
    const progress = player.driverProgress ?? emptyDriverProgress()
    const next = finishDriverRace(progress, raceId, finish, now)
    if (next === progress) return player
    const ticket = progress.active
    const updated = { ...player, driverProgress: next }
    if (!ticket || ticket.tuningUsed === undefined) return updated
    return { ...updated, tuningUsage: recordTuningUsage(player.tuningUsage,
      { mode: 'race', car: ticket.car, tuning: ticket.tuningUsed, at: now }) }
  }, undefined, now)
  const receipt = current.driverProgress && driverReceipt(current.driverProgress, raceId)
  if (!receipt) throw new Error('Driver XP receipt not stored.')
  return receipt
}

/** Read-only reconciliation after an ambiguous response, never a new award. */
export async function readDriverReceipt(config: ApiConfig, userId: string, raceId: string): Promise<DriverReceipt> {
  const progress = (await readProgress(config, userId))?.driverProgress
  const receipt = progress && driverReceipt(progress, raceId)
  if (!receipt) throw new HttpError(HTTP_STATUS.notFound, 'XP receipt not found.')
  return receipt
}

/** Claims are permanent account entitlements derived solely from committed XP.
 * The wallet receipt and claimed-level marker commit in the same batch. */
export function applyDriverLevelClaim(player: PlayerProgress, level: number, featured: CarId): PlayerProgress {
  const progress = player.driverProgress ?? emptyDriverProgress()
  if (progress.claimedLevels?.includes(level)) return player
  if (level > driverLevel(progress.totalXp).level) throw new HttpError(HTTP_STATUS.conflict, 'Driver level not reached.')
  const count = driverLevelRewardCans(level - 1, level)
  if (player.ledger.balance > Number.MAX_SAFE_INTEGER - count) throw new HttpError(HTTP_STATUS.conflict, 'Paint inventory limit reached.')
  const inventory = addRandomCans(player.ledger.inventory, count, () => randomInt(2 ** 32) / 2 ** 32,
    featured)
  return { ...player, ledger: { ...player.ledger, inventory, balance: paintTotal(inventory) },
    driverProgress: { ...progress, claimedLevels: [...(progress.claimedLevels ?? []), level].sort((a, b) => a - b) } }
}

export async function claimDriverLevel(config: ApiConfig, userId: string, level: unknown, now: number, featuredCar?: CarId): Promise<{ progress: PlayerProgress; transaction: PaintTransaction }> {
  if (!isDriverRewardLevel(level)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid driver reward level.')
  const sourceId = `driver:level:${level}`
  const featured = featuredCar ?? await resolveFeaturedPaintCar(config, now)
  const result = await changeProgressWithReceipt(config, userId, player => applyDriverLevelClaim(player, level, featured),
    { type: 'driver-level-reward', sourceId, level }, now)
  const transaction = result.transaction ?? await readPaintTransaction(config, userId, `paint:${sourceId}`)
  if (transaction?.type !== 'driver-level-reward' || !result.progress.driverProgress?.claimedLevels?.includes(level))
    throw new Error('Driver reward receipt unavailable.')
  return { progress: result.progress, transaction }
}
