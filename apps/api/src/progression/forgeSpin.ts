import { confirmWheelReceipt } from '../../../../src/domain/progression/forgePassReceipt.js'
import { paintDraw, type PlayerProgress } from './progress.js'
import type { CarId } from '../../../../src/domain/carId.js'
import { addRandomCans, paintRewardSummary, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { isForgeSpin, forgeLevel, forgeSpinSourceId, type ForgeSpin } from '../../../../src/domain/progression/forgePass.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { changeProgressWithReceipt, readPaintTransaction } from './repository.js'

const SPIN_FIELDS = 3

function decodeSpin(body: Record<string, unknown>): ForgeSpin {
  if (Object.keys(body).length !== SPIN_FIELDS || !isForgeSpin(body))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Forge Pass spin.')
  return body
}

function matchingSpin(player: PlayerProgress, spin: ForgeSpin) {
  return player.forgePass?.spins.find(item => item.day === spin.day && item.lane === spin.lane)
}

function applySpin(player: PlayerProgress, spin: ForgeSpin, featured: CarId): PlayerProgress {
  const pass = player.forgePass
  if (!pass || pass.seasonId !== spin.seasonId || forgeLevel(pass) < spin.day)
    throw new HttpError(HTTP_STATUS.conflict, 'Earn more Forge Pass levels to unlock this spin.')
  if (matchingSpin(player, spin)) return player
  const { ledger } = player
  if (ledger.balance >= Number.MAX_SAFE_INTEGER) throw new HttpError(HTTP_STATUS.conflict, 'Paint inventory limit reached.')
  const inventory = addRandomCans(ledger.inventory, 1, paintDraw, featured)
  const [can] = paintRewardSummary(ledger.inventory, inventory)
  if (can?.count !== 1) throw new Error('Missing Forge Pass paint can.')
  return { ...player, ledger: { ...ledger, inventory, balance: paintTotal(inventory) },
    forgePass: { ...pass, spins: [...pass.spins, { ...spin, color: can.color }] } }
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
