import { PASS_NAME } from '../../../../src/domain/gameBrand.js'
import { confirmWheelBatchReceipts, confirmWheelReceipt } from '../../../../src/domain/progression/forgePassReceipt.js'
import { paintDraw, playerSeasonPass, storeSeasonProgress, type PlayerProgress } from './progress.js'
import type { CarId } from '../../../../src/domain/carId.js'
import { addRandomCans, paintRewardSummary, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { decodeForgeSpinBatch, isForgeSpin, forgeLevel, forgeSpinSourceId, type ForgeSpin } from '../../../../src/domain/progression/forgePass.js'
import { decodeSpinRequest, decodeSpinBatchRequest } from '../../../../src/domain/progression/seasonProgress.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { changeProgressWithLiveReceipts, changeProgressWithReceipt, readPaintTransaction } from './repository.js'

const SPIN_FIELDS = 3

export function decodeSpin(body: Record<string, unknown>): ForgeSpin {
  const spin = decodeSpinRequest(body)
  if (Object.keys(body).length !== SPIN_FIELDS || !spin || (spin.seasonId === winterSeason.id && !isForgeSpin(spin)))
    throw new HttpError(HTTP_STATUS.badRequest, `Invalid ${PASS_NAME} spin.`)
  return spin
}

export function matchingSpin(player: PlayerProgress, spin: ForgeSpin) {
  return playerSeasonPass(player, spin.seasonId)?.progress.spins.find(item => item.day === spin.day && item.lane === spin.lane)
}

export function applySpin(player: PlayerProgress, spin: ForgeSpin, featured: CarId, draw = paintDraw): PlayerProgress {
  const owned = playerSeasonPass(player, spin.seasonId)
  const pass = owned?.progress
  if (owned && !isForgeSpin(spin, owned.season)) throw new HttpError(HTTP_STATUS.badRequest, `Invalid ${PASS_NAME} spin.`)
  if (!pass || pass.seasonId !== spin.seasonId || forgeLevel(pass) < spin.day)
    throw new HttpError(HTTP_STATUS.conflict, `Earn more ${PASS_NAME} levels to unlock this spin.`)
  if (!owned) throw new Error('Missing Forge Pass definition.')
  if (matchingSpin(player, spin)) return player
  const { ledger } = player
  if (ledger.balance >= Number.MAX_SAFE_INTEGER) throw new HttpError(HTTP_STATUS.conflict, 'Paint inventory limit reached.')
  const inventory = addRandomCans(ledger.inventory, 1, draw, featured)
  const [can] = paintRewardSummary(ledger.inventory, inventory)
  if (can?.count !== 1) throw new Error('Missing Forge Pass paint can.')
  return storeSeasonProgress({ ...player, ledger: { ...ledger, inventory, balance: paintTotal(inventory) } },
    owned.season, { ...pass, spins: [...pass.spins, { ...spin, color: can.color }] })
}

export async function claimForgeSpinBatch(config: ApiConfig, userId: string, body: Record<string, unknown>, now: number, featured: CarId) {
  const spins = Object.keys(body).length === 1 ? decodeSpinBatchRequest(body.spins) : undefined
  if (!spins || spins.some(spin => spin.seasonId !== spins[0]?.seasonId))
    throw new HttpError(HTTP_STATUS.badRequest, `Invalid ${PASS_NAME} spin batch.`)
  if (spins[0]?.seasonId === winterSeason.id && !decodeForgeSpinBatch(spins))
    throw new HttpError(HTTP_STATUS.badRequest, `Invalid ${PASS_NAME} spin batch.`)
  const draws: number[] = []
  const result = await changeProgressWithLiveReceipts(config, userId, spins.map(forgeSpinSourceId), (player, index) => {
    const spin = spins[index]
    if (!spin) throw new Error('Missing Forge Pass spin.')
    if (matchingSpin(player, spin)) throw new HttpError(HTTP_STATUS.conflict, 'Some spins were already used. Reopen the pass to refresh.')
    return applySpin(player, spin, featured, () => draws[index] ??= paintDraw())
  }, now)
  const season = spins[0] && playerSeasonPass(result.progress, spins[0].seasonId)
  if (!season) throw new Error('Missing Forge Pass progress.')
  confirmWheelBatchReceipts(spins, season.progress, result.transactions, season.season)
  return result
}

export async function claimForgeSpin(config: ApiConfig, userId: string, body: Record<string, unknown>, now: number, featured: CarId) {
  const spin = decodeSpin(body)
  const sourceId = forgeSpinSourceId(spin)
  const result = await changeProgressWithReceipt(config, userId, player => applySpin(player, spin, featured),
    { type: 'live-event-reward', sourceId }, now)
  const transaction = result.transaction ?? await readPaintTransaction(config, userId, `paint:${sourceId}`)
  if (!transaction) throw new Error('Forge Pass spin receipt unavailable.')
  const season = playerSeasonPass(result.progress, spin.seasonId)
  if (!season) throw new Error('Missing Forge Pass progress.')
  confirmWheelReceipt(spin, season.progress, transaction, season.season)
  return { progress: result.progress, transaction }
}
