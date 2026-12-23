import { equipSeasonBackground } from './seasonBackgroundOwnership.js'
import { GAME_NAME, PASS_NAME } from '../../../../src/domain/gameBrand.js'
import type { CarId } from '../../../../src/domain/carId.js'
import { decodeForgeSpinBatch, forgeSpinSourceId, type ForgeSpin } from '../../../../src/domain/progression/forgePass.js'
import { confirmWheelBatchReceipts, confirmWheelReceipt } from '../../../../src/domain/progression/forgePassReceipt.js'
import { isDriverRewardLevel } from '../../../../src/domain/progression/driverXp.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { applyDriverLevelClaim } from './driverProgressRepository.js'
import { applySpin, decodeSpin } from './forgeSpin.js'
import { advanceRehearsalDaily, advanceRehearsalLevel, acknowledgeRacerCard, claimReward, decodeQuestClaim, decodePaintConversion, equipPaint, equipOutfit, equipProfileAvatar, exchangePaint, paintDraw, recordVerifiedActivity, refreshProgress, requireRevision, type PlayerProgress } from './progress.js'
import { prepareScopedPaintChange, type EconomyCommand } from './repository.js'
import type { RehearsalRun } from './rehearsalStore.js'
import { advanceRehearsalEvents, type RehearsalEvents } from './rehearsalEvents.js'
import { activityReceipt, decodeCasualActivity, requireCurrentActivity } from './verifiedActivity.js'

export type RehearsalAction = 'activity' | 'advance' | 'claim' | 'driver-claim' | 'paint' | 'paint-convert' | 'outfit' | 'avatar' | 'season-background' | 'card-reveal' | 'forge-pass/spin' | 'forge-pass/spin-batch'
type Change = (run: RehearsalRun) => RehearsalRun
interface CommandContext { readonly now: number; readonly featured: CarId; readonly events?: RehearsalEvents }
export interface PreparedRehearsalAction {
  readonly change: Change
  readonly receipts?: (run: RehearsalRun) => { transaction?: PaintTransaction; transactions?: readonly PaintTransaction[] }
}

function receipt(run: RehearsalRun, source: string) {
  return run.transactions.find(transaction => transaction.id === `paint:${source}`)
}

function walletChange(run: RehearsalRun, change: (progress: PlayerProgress) => PlayerProgress, now: number, economy?: EconomyCommand): RehearsalRun {
  if (economy && receipt(run, economy.sourceId)) return run
  const result = prepareScopedPaintChange(run.progress, change(run.progress), now, economy)
  if (result.progress === run.progress) return run
  return { ...run, progress: result.progress,
    transactions: result.transaction ? [...run.transactions, result.transaction] : run.transactions }
}

function withReceipt(change: (player: PlayerProgress) => PlayerProgress, now: number, economy: EconomyCommand): PreparedRehearsalAction {
  return { change: run => walletChange(run, change, now, economy), receipts: run => {
    const transaction = receipt(run, economy.sourceId)
    return transaction ? { transaction } : {}
  } }
}

/** Casual quest events have the same validation as the live economy but cannot
 * produce any live activity records, entitlements or public results. */
function activityChange(body: Record<string, unknown>, { now, events }: CommandContext): Change {
  if (body.economyProtocol !== 1) throw new HttpError(HTTP_STATUS.upgradeRequired, `Update ${GAME_NAME} to earn online missions.`)
  const activity = decodeCasualActivity(body, now)
  requireCurrentActivity(activity, now)
  return run => {
    const evidence = activityReceipt(run.userId, activity, now, true)
    const previous = run.activities.find(row => row.id === evidence.id)
    if (previous) {
      if (previous.fingerprint !== evidence.fingerprint) throw new HttpError(HTTP_STATUS.conflict, 'Activity already recorded.')
      return run
    }
    const daily = advanceRehearsalDaily(recordVerifiedActivity(run.progress, now, activity.id, activity.event), now)
    const progress = events ? advanceRehearsalEvents(daily, events, activity, now) : daily
    return { ...run, progress, activities: [...run.activities, evidence] }
  }
}

function prepareSpin(spin: ForgeSpin, { now, featured }: CommandContext): PreparedRehearsalAction {
  const sourceId = forgeSpinSourceId(spin)
  const draw = paintDraw()
  const command = withReceipt(player => applySpin(player, spin, featured, () => draw), now,
    { type: 'live-event-reward', sourceId })
  return { change: command.change, receipts: run => {
    const transaction = receipt(run, sourceId)
    if (!transaction) throw new Error('Missing rehearsal spin receipt.')
    confirmWheelReceipt(spin, run.progress.forgePass, transaction)
    return { transaction }
  } }
}

function spinBatchChanges(spins: readonly ForgeSpin[], context: CommandContext): PreparedRehearsalAction {
  const actions = spins.map(spin => prepareSpin(spin, context))
  return { change: run => {
    const sources = spins.map(forgeSpinSourceId)
    const redeemed = sources.filter(source => receipt(run, source)).length
    if (redeemed === sources.length) return run
    if (redeemed) throw new HttpError(HTTP_STATUS.conflict, 'Some spins were already used. Reopen the pass to refresh.')
    return actions.reduce((state, action) => action.change(state), run)
  }, receipts: run => {
    const transactions = spins.map(spin => receipt(run, forgeSpinSourceId(spin)))
    if (transactions.some(transaction => !transaction)) throw new Error('Missing rehearsal spin batch receipt.')
    const confirmed = transactions.filter((transaction): transaction is PaintTransaction => transaction !== undefined)
    confirmWheelBatchReceipts(spins, run.progress.forgePass, confirmed)
    return { transactions: confirmed }
  } }
}

function prepareEquip(action: 'paint' | 'outfit' | 'avatar' | 'season-background', body: Record<string, unknown>, now: number): Change {
  return run => walletChange(run, current => {
    requireRevision(current, body)
    const refreshed = refreshProgress(current, now)
    if (action === 'season-background') return equipSeasonBackground(refreshed, body)
    return action === 'paint' ? equipPaint(refreshed, body) : action === 'outfit' ? equipOutfit(refreshed, body) : equipProfileAvatar(refreshed, body)
  }, now)
}

function questClaim(body: Record<string, unknown>, { now, featured }: CommandContext) {
  const claim = decodeQuestClaim(body)
  return withReceipt(player => claimReward(player, now, claim, featured), now,
    { type: 'quest-reward', sourceId: `quest:${claim.period}:${claim.periodId}:${claim.reward}` })
}

function driverClaim(body: Record<string, unknown>, { now, featured }: CommandContext) {
  const level = body.level
  if (!isDriverRewardLevel(level)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid driver reward level.')
  return withReceipt(player => applyDriverLevelClaim(player, level, featured), now,
    { type: 'driver-level-reward', sourceId: `driver:level:${level}`, level })
}

function paintConversion(body: Record<string, unknown>, now: number) {
  const command = decodePaintConversion(body)
  return withReceipt(player => exchangePaint(player, command), now,
    { type: 'paint-conversion', sourceId: command.sourceId })
}

function advance(body: Record<string, unknown>): Change {
  return run => {
    requireRevision(run.progress, body)
    const progress = advanceRehearsalLevel(run.progress)
    return progress === run.progress ? run : { ...run, progress }
  }
}

function prepareBatch(body: Record<string, unknown>, context: CommandContext) {
  const spins = Object.keys(body).length === 1 ? decodeForgeSpinBatch(body.spins) : undefined
  if (!spins) throw new HttpError(HTTP_STATUS.badRequest, `Invalid ${PASS_NAME} spin batch.`)
  return spinBatchChanges(spins, context)
}

export function prepareRehearsalAction(action: RehearsalAction, body: Record<string, unknown>, context: CommandContext): PreparedRehearsalAction {
  switch (action) {
    case 'activity': return { change: activityChange(body, context) }
    case 'advance': return { change: advance(body) }
    case 'claim': return questClaim(body, context)
    case 'driver-claim': return driverClaim(body, context)
    case 'paint-convert': return paintConversion(body, context.now)
    case 'paint': case 'outfit': case 'avatar': case 'season-background': return { change: prepareEquip(action, body, context.now) }
    case 'card-reveal': return { change: run => ({ ...run, progress: acknowledgeRacerCard(run.progress, body) }) }
    case 'forge-pass/spin': return prepareSpin(decodeSpin(body), context)
    case 'forge-pass/spin-batch': return prepareBatch(body, context)
  }
}
