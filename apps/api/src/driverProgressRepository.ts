import { randomInt } from 'node:crypto'
import { addRandomCans, featuredPaintCar, paintRewardSummary, paintTotal } from '../../../src/domain/progression/carPaint.js'
import { driverLevel, driverLevelRewardCans } from '../../../src/domain/progression/driverXp.js'
import { periodIds } from '../../../src/domain/progression/quests.js'
import type { PlayerProgress } from './progress.js'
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

function finishWithLevelReward(player: PlayerProgress, raceId: string, finish: DriverFinish, now: number): PlayerProgress {
  const previous = player.driverProgress ?? emptyDriverProgress()
  const next = finishDriverRace(previous, raceId, finish, now)
  const count = driverLevelRewardCans(driverLevel(previous.totalXp).level, driverLevel(next.totalXp).level)
  if (!count) return { ...player, driverProgress: next }
  if (player.ledger.balance > Number.MAX_SAFE_INTEGER - count) throw new HttpError(409, 'Paint inventory limit reached.')
  const inventory = addRandomCans(player.ledger.inventory, count, () => randomInt(2 ** 32) / 2 ** 32,
    featuredPaintCar(periodIds(now).weekly))
  const paintRewards = paintRewardSummary(player.ledger.inventory, inventory)
  return { ...player, ledger: { ...player.ledger, inventory, balance: paintTotal(inventory) },
    driverProgress: { ...next, receipts: next.receipts.map(receipt => receipt.raceId === raceId ? { ...receipt, paintRewards } : receipt) } }
}

/** Never enqueue this mutation for offline replay. Only an authenticated
 * finish request may consume the currently active authorization. */
export async function recordDriverFinish(config: ApiConfig, userId: string, raceId: string, finish: DriverFinish, now: number): Promise<DriverReceipt> {
  const current = await changeProgress(config, userId, player => finishWithLevelReward(player, raceId, finish, now),
    { type: 'driver-level-reward', sourceId: 'driver:' + raceId }, now)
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
