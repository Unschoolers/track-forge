import { CAR_IDS, isCarId } from '../carId.js'
import { CAR_PALETTE, createPaintInventory, featuredPaintCar, isPaintColor, PAINT_IDS, paintDropRate, paintUnlockCost, type PaintInventory } from './carPaint.js'
import { periodIds, QUEST_REWARDS, rewardCans, type QuestReward } from './quests.js'
import { announcementId } from './inbox.js'
import type { PaintTransaction } from './paintTransaction.js'

export type PaintEconomyIssue = 'identity' | 'opening' | 'quest-source' | 'quest-amount' | 'weekly-color' | 'purchase-source' | 'purchase-amount' | 'gift-source' | 'gift-amount'
export interface PaintEconomyTotals {
  readonly transactions: number
  readonly openings: number
  readonly legacyOpenings: number
  readonly claims: number
  readonly dailyClaims: number
  readonly weeklyClaims: number
  readonly unlocks: number
  readonly earned: PaintInventory
  readonly spent: PaintInventory
  /** Expected drop counts multiplied by 400: exact integers, additive between pages. */
  readonly expected400: PaintInventory
  readonly issues: Readonly<Partial<Record<PaintEconomyIssue, number>>>
}

function questSource(tx: PaintTransaction) {
  const [prefix, period, rawId, reward, ...extra] = tx.sourceId.split(':')
  if (prefix !== 'quest' || (period !== 'daily' && period !== 'weekly') || !rawId || !/^-?[0-9]+$/.test(rawId) ||
      !Number.isSafeInteger(Number(rawId)) || !QUEST_REWARDS.some(kind => kind === reward) || extra.length) return null
  return { period, id: Number(rawId), reward: reward as QuestReward } as const
}

/** Version 1 checks use the version 1 economy rules. New rules require a new version. */
export function paintEconomyIssues(tx: PaintTransaction): PaintEconomyIssue[] {
  const issues: PaintEconomyIssue[] = []
  if (tx.id !== 'paint:' + tx.sourceId) issues.push('identity')
  if (tx.type === 'opening-balance') {
    if (tx.sequence !== 1 || tx.sourceId !== 'opening') issues.push('opening')
    return issues
  }
  if (tx.sequence === 1) issues.push('opening')
  if (tx.type === 'inbox-gift') {
    if (!tx.sourceId.startsWith('inbox:') || !announcementId(tx.sourceId.slice(6))) issues.push('gift-source')
    const total = PAINT_IDS.reduce((sum, color) => sum + (tx.delta[color] ?? 0), 0)
    if (total < 1 || total > 100 || PAINT_IDS.some(color => (tx.delta[color] ?? 0) < 0)) issues.push('gift-amount')
    return issues
  }
  if (tx.type === 'quest-reward') {
    const source = questSource(tx)
    if (!source || periodIds(tx.earnedAt ?? tx.timestamp)[source.period] !== source.id) { issues.push('quest-source'); return issues }
    const total = PAINT_IDS.reduce((sum, color) => sum + (tx.delta[color] ?? 0), 0)
    if (total !== rewardCans(source.period, source.reward) || PAINT_IDS.some(color => (tx.delta[color] ?? 0) < 0)) issues.push('quest-amount')
    if (source.period === 'weekly') {
      const palette: readonly string[] = CAR_PALETTE[featuredPaintCar(source.id)]
      if (PAINT_IDS.some(color => (tx.delta[color] ?? 0) !== 0 && !palette.includes(color))) issues.push('weekly-color')
    }
  } else {
    const [prefix, car, color, ...extra] = tx.sourceId.split(':')
    if (prefix !== 'unlock' || !isCarId(car) || !isPaintColor(color) || extra.length) { issues.push('purchase-source'); return issues }
    const cost = paintUnlockCost(car, color)
    if (cost === undefined || tx.delta[color] !== -cost || Object.keys(tx.delta).length !== 1) issues.push('purchase-amount')
  }
  return issues
}

/** Additive metrics exclude imported/opening balances from earnings and drop rates. */
export function summarizePaintEconomy(transactions: readonly PaintTransaction[]): PaintEconomyTotals {
  const earned = { ...createPaintInventory() }
  const spent = { ...createPaintInventory() }
  const expected400 = { ...createPaintInventory() }
  const issues: Partial<Record<PaintEconomyIssue, number>> = {}
  let openings = 0, legacyOpenings = 0, claims = 0, dailyClaims = 0, weeklyClaims = 0, unlocks = 0
  for (const tx of transactions) {
    const defects = paintEconomyIssues(tx)
    for (const defect of defects) issues[defect] = (issues[defect] ?? 0) + 1
    if (tx.type === 'opening-balance') { openings++; if (tx.legacyImported) legacyOpenings++; continue }
    if (tx.type === 'paint-purchase') {
      unlocks++
      for (const color of PAINT_IDS) spent[color] += Math.max(0, -(tx.delta[color] ?? 0))
      continue
    }
    if (tx.type === 'inbox-gift') continue // Gifts are audited in the wallet, not included in quest drop statistics.
    claims++
    for (const color of PAINT_IDS) earned[color] += Math.max(0, tx.delta[color] ?? 0)
    const source = questSource(tx)
    if (!source) continue
    if (source.period === 'weekly') weeklyClaims++; else dailyClaims++
    // An invalid transaction remains observable in actual counts, but only valid reward rules define expectations.
    if (defects.length) continue
    const featured = featuredPaintCar(periodIds(tx.earnedAt ?? tx.timestamp).weekly)
    const count = rewardCans(source.period, source.reward)
    for (const car of CAR_IDS) {
      if (source.period === 'weekly' && car !== featured) continue
      for (const color of CAR_PALETTE[car]) expected400[color] += count * (paintDropRate(car, color, featured) ?? 0) * (source.period === 'weekly' ? 4 : 1)
    }
  }
  if (PAINT_IDS.some(color => !Number.isSafeInteger(earned[color]) || !Number.isSafeInteger(spent[color]) || !Number.isSafeInteger(expected400[color]))) throw new Error('Paint analytics count overflow.')
  return { transactions: transactions.length, openings, legacyOpenings, claims, dailyClaims, weeklyClaims, unlocks, earned, spent, expected400, issues }
}

export interface PaintWalletAudit {
  readonly complete: boolean
  readonly matches: boolean
  readonly scanned: number
  readonly snapshotSequence: number
  readonly remainingBefore: number | null
  readonly sequenceErrors: number
  readonly negativeHistoricalBalances: number
  readonly mismatchedColors: readonly string[]
  readonly reconstructed: PaintInventory | null
  readonly totals: PaintEconomyTotals
  /** Time since ledger opening (not playtime), available only on complete audit. */
  readonly meanUnlockAgeMs: number | null
}

/** Transactions are supplied newest first, bounded by the captured projection sequence.
 * Reverse replay detects sequence gaps, historical overdrafts and projection drift. */
export function auditPaintWallet(inventory: PaintInventory, sequence: number, transactions: readonly PaintTransaction[]): PaintWalletAudit {
  const remaining = Object.fromEntries(PAINT_IDS.map(color => [color, BigInt(inventory[color])])) as Record<typeof PAINT_IDS[number], bigint>
  let next = sequence, sequenceErrors = 0, negativeHistoricalBalances = 0
  let openingAt: number | undefined
  const purchaseTimes: number[] = []
  for (const tx of transactions) {
    if (tx.sequence !== next) sequenceErrors++
    next = tx.sequence - 1
    if (tx.type === 'opening-balance' && tx.sequence === 1) openingAt = tx.timestamp
    if (tx.type === 'paint-purchase') purchaseTimes.push(tx.timestamp)
    for (const color of PAINT_IDS) {
      remaining[color] -= BigInt(tx.delta[color] ?? 0)
      if (remaining[color] < 0n) negativeHistoricalBalances++
    }
  }
  const complete = next === 0 && openingAt !== undefined
  const mismatchedColors = complete ? PAINT_IDS.filter(color => remaining[color] !== 0n) : []
  const values = PAINT_IDS.map(color => BigInt(inventory[color]) - remaining[color])
  const reconstructed = complete && values.every(value => value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER))
    ? Object.fromEntries(PAINT_IDS.map((color, index) => [color, Number(values[index])])) as PaintInventory : null
  const totals = summarizePaintEconomy(transactions)
  const matches = complete && !sequenceErrors && !negativeHistoricalBalances && !mismatchedColors.length && !Object.keys(totals.issues).length && totals.openings === 1
  const opened = openingAt
  const meanUnlockAgeMs = matches && opened !== undefined && purchaseTimes.length
    ? purchaseTimes.reduce((sum, time) => sum + (time - opened), 0) / purchaseTimes.length : null
  return { complete, matches, scanned: transactions.length, snapshotSequence: sequence,
    remainingBefore: next > 0 ? next + 1 : null, sequenceErrors, negativeHistoricalBalances,
    mismatchedColors, reconstructed, totals, meanUnlockAgeMs }
}
