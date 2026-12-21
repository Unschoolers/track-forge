import { PASS_NAME } from '../../../../src/domain/gameBrand.js'
import { confirmWheelBatchReceipts, confirmWheelReceipt } from '../../../../src/domain/progression/forgePassReceipt.js'
import { paintDraw, type PlayerProgress } from './progress.js'
import type { CarId } from '../../../../src/domain/carId.js'
import { addRandomCans, paintRewardSummary, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { decodeForgeSpinBatch, isForgeSpin, forgeLevel, forgeSpinSourceId, type ForgeSpin } from '../../../../src/domain/progression/forgePass.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { changeProgressWithLiveReceipts, changeProgressWithReceipt, readPaintTransaction } from './repository.js'

const SPIN_FIELDS = 3

export function decodeSpin(body: Record<string, unknown>): ForgeSpin {
  if (Object.keys(body).length !== SPIN_FIELDS || !isForgeSpin(body))
    throw new HttpError(HTTP_STATUS.badRequest, `Invalid ${PASS_NAME} spin.`)
  return body
}

export function matchingSpin(player: PlayerProgress, spin: ForgeSpin) {
  return player.forgePass?.spins.find(item => item.day === spin.day && item.lane === spin.lane)
}

export function applySpin(player: PlayerProgress, spin: ForgeSpin, featured: CarId, draw = paintDraw): PlayerProgress {
  const pass = player.forgePass
  if (!pass || pass.seasonId !== spin.seasonId || forgeLevel(pass) < spin.day)
    throw new HttpError(HTTP_STATUS.conflict, `Earn more ${PASS_NAME} levels to unlock this spin.`)
  if (matchingSpin(player, spin)) return player
  const { ledger } = player
  if (ledger.balance >= Number.MAX_SAFE_INTEGER) throw new HttpError(HTTP_STATUS.conflict, 'Paint inventory limit reached.')
  const inventory = addRandomCans(ledger.inventory, 1, draw, featured)
  const [can] = paintRewardSummary(ledger.inventory, inventory)
  if (can?.count !== 1) throw new Error('Missing Forge Pass paint can.')
  return { ...player, ledger: { ...ledger, inventory, balance: paintTotal(inventory) },
    forgePass: { ...pass, spins: [...pass.spins, { ...spin, color: can.color }] } }
}

/** All ten slots and their individual receipts commit together. Reuse draws
 * across ETag retries; a replay reads the original committed receipts. */
export async function claimForgeSpinBatch(config: ApiConfig, userId: string, body: Record<string, unknown>, now: number, featured: CarId) {
  const spins = Object.keys(body).length === 1 ? decodeForgeSpinBatch(body.spins) : undefined
  if (!spins) throw new HttpError(HTTP_STATUS.badRequest, `Invalid ${PASS_NAME} spin batch.`)
  const draws: number[] = []
  const result = await changeProgressWithLiveReceipts(config, userId, spins.map(forgeSpinSourceId), (player, index) => {
    const spin = spins[index]
    if (!spin) throw new Error('Missing Forge Pass spin.')
    if (matchingSpin(player, spin)) throw new HttpError(HTTP_STATUS.conflict, 'Some spins were already used. Reopen the pass to refresh.')
    return applySpin(player, spin, featured, () => draws[index] ??= paintDraw())
  }, now)
  confirmWheelBatchReceipts(spins, result.progress.forgePass, result.transactions)
  return result
}

/** Spin rights earned during the season survive expiry. The fixed receipt key,
 * wallet delta and resulting color commit together, even across concurrent devices. */
export async function claimForgeSpin(config: ApiConfig, userId: string, body: Record<string, unknown>, now: number, featured: CarId) {
  const spin = decodeSpin(body)
  const sourceId = forgeSpinSourceId(spin)
  const result = await changeProgressWithReceipt(config, userId, player => applySpin(player, spin, featured),
    { type: 'live-event-reward', sourceId }, now)
  const transaction = result.transaction ?? await readPaintTransaction(config, userId, `paint:${sourceId}`)
  if (!transaction) throw new Error('Forge Pass spin receipt unavailable.')
  confirmWheelReceipt(spin, result.progress.forgePass, transaction)
  return { progress: result.progress, transaction }
}
