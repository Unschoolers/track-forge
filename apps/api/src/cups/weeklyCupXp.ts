import { MAX_HISTORY_CUPS } from '../../../../src/domain/progression/progressionHistory.js'
import { WEEKLY_CUP_XP, weeklyCupXpEligible, weeklyCupXpTotal, validHistoricalCupXp } from '../../../../src/domain/progression/weeklyCupXp.js'
import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import type { RacerCardAward } from '../../../../src/domain/progression/racerCards.js'
import { emptyDriverProgress, preserveLegacyReactions } from '../progression/driverProgress.js'
import { advanceForgePassFromCup, type PlayerProgress } from '../progression/progress.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'

const MAX_CUP_XP_RECEIPTS = MAX_HISTORY_CUPS

function validReceipt(key: string, value: unknown): boolean {
  const week = Number(key)
  if (String(week) !== key || !weeklyCupXpEligible(week) || !value || typeof value !== 'object') return false
  if (!('xp' in value) || !('settled' in value) || typeof value.settled !== 'boolean') return false
  return validHistoricalCupXp(week, value.xp, value.settled)
}

export function validWeeklyCupXpReceipts(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return entries.length <= MAX_CUP_XP_RECEIPTS && entries.every(([key, receipt]) => validReceipt(key, receipt))
}

/** Only call with an accepted publication or an authoritative closed placement.
 * The account's ETag-protected progress replacement commits XP and its permanent
 * week receipt together. A settlement can recover a missing completion grant. */
export function grantWeeklyCupXp(current: PlayerProgress, week: number, settlement?: Pick<RacerCardAward, 'rank' | 'entrants'>): PlayerProgress {
  if (!weeklyCupXpEligible(week)) return current
  const receipts = current.weeklyCupXp ?? {}
  const previous = receipts[String(week)]
  if (previous?.settled || (previous && !settlement)) return current
  if (!previous && Object.keys(receipts).length >= MAX_CUP_XP_RECEIPTS)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup XP history limit reached.')
  const xp = settlement ? weeklyCupXpTotal(settlement.rank, settlement.entrants) : WEEKLY_CUP_XP.Common
  const driver = preserveLegacyReactions(current.driverProgress ?? emptyDriverProgress())
  const totalXp = driver.totalXp + xp - (previous?.xp ?? 0)
  if (!Number.isSafeInteger(totalXp)) throw new HttpError(HTTP_STATUS.conflict, 'Lifetime XP limit reached.')
  return { ...current, driverProgress: { ...driver, totalXp },
    weeklyCupXp: { ...receipts, [String(week)]: { xp, settled: Boolean(settlement) } } }
}

/** XP and the seasonal milestone share the same player transaction. */
export function grantWeeklyCupRewards(current: PlayerProgress, week: number, forgeAcceptedAt?: number,
  settlement?: Pick<RacerCardAward, 'rank' | 'entrants'>, season?: SeasonDefinition): PlayerProgress {
  const progress = grantWeeklyCupXp(current, week, settlement)
  return forgeAcceptedAt === undefined ? progress : advanceForgePassFromCup(progress, week, forgeAcceptedAt, season)
}
