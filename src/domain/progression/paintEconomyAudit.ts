import { CAR_IDS, isCarId } from '../carId.js'
import { CAR_PALETTE, createPaintInventory, featuredPaintCar, isPaintColor, PAINT_IDS, paintDropRate, paintUnlockCost, type PaintInventory } from './carPaint.js'
import { periodIds, QUEST_REWARDS, rewardCans, type QuestReward } from './quests.js'
import { announcementId } from './inbox.js'
import { validLiveEventReward, validDriverLevelReward, validPaintConversion, validShopSale, type PaintTransaction } from './paintTransaction.js'

export type PaintEconomyIssue = 'identity' | 'opening' | 'quest-source' | 'quest-amount' | 'weekly-color' | 'purchase-source' | 'purchase-amount' | 'gift-source' | 'gift-amount' | 'conversion-amount' | 'driver-level-amount' | 'live-event-reward' | 'shop-sale-amount'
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

function rewardDelta(tx: PaintTransaction) {
  return { total: PAINT_IDS.reduce((sum, color) => sum + (tx.delta[color] ?? 0), 0),
    negative: PAINT_IDS.some(color => (tx.delta[color] ?? 0) < 0) }
}

function purchaseIssue(tx: PaintTransaction): PaintEconomyIssue | undefined {
  const [prefix, car, color, ...extra] = tx.sourceId.split(':')
  if (prefix !== 'unlock' || !isCarId(car) || !isPaintColor(color) || extra.length) return 'purchase-source'
  const cost = paintUnlockCost(car, color)
  if (cost === undefined || tx.delta[color] !== -cost || Object.keys(tx.delta).length !== 1) return 'purchase-amount'
}

function validGiftSource(sourceId: string): boolean {
  return /^admin-gift:[a-f0-9]{32}$/.test(sourceId) ||
    (sourceId.startsWith('inbox:') && Boolean(announcementId(sourceId.slice(6))))
}

function meanUnlockAge(openingAt: number | undefined, purchaseTimes: readonly number[]): number | null {
  if (openingAt === undefined || !purchaseTimes.length) return null
  return purchaseTimes.reduce((sum, time) => sum + (time - openingAt), 0) / purchaseTimes.length
}

/** Historical rules remain fixed; changed reward and conversion policies identify their version in the receipt. */
export function paintEconomyIssues(tx: PaintTransaction): PaintEconomyIssue[] {
  const issues: PaintEconomyIssue[] = []
  if (tx.id !== `paint:${tx.sourceId}`) issues.push('identity')
  if (tx.type === 'opening-balance') {
    if (tx.sequence !== 1 || tx.sourceId !== 'opening') issues.push('opening')
    return issues
  }
  if (tx.sequence === 1) issues.push('opening')
  appendTransactionTypeIssues(tx, issues)
  return issues
}

function appendTransactionTypeIssues(tx: PaintTransaction, issues: PaintEconomyIssue[]): void {
  switch (tx.type) {
    case 'live-event-reward':
      if (!validLiveEventReward(tx.sourceId, tx.delta)) issues.push('live-event-reward')
      break
    case 'shop-sale':
      if (!validShopSale(tx.sourceId, tx.delta, tx.shopSale)) issues.push('shop-sale-amount')
      break
    case 'inbox-gift': appendGiftIssues(tx, issues); break
    case 'paint-conversion':
      if (!validPaintConversion(tx.sourceId, tx.delta)) issues.push('conversion-amount')
      break
    case 'driver-level-reward':
      if (!validDriverLevelReward(tx.sourceId, tx.delta, tx.driverLevels)) issues.push('driver-level-amount')
      break
    case 'quest-reward': appendQuestIssues(tx, issues); break
    default: {
      const issue = purchaseIssue(tx)
      if (issue) issues.push(issue)
    }
  }
}

function appendGiftIssues(tx: PaintTransaction, issues: PaintEconomyIssue[]): void {
  if (!validGiftSource(tx.sourceId)) issues.push('gift-source')
  const { total, negative } = rewardDelta(tx)
  if (total < 1 || total > 100 || negative) issues.push('gift-amount')
}

function appendQuestIssues(tx: PaintTransaction, issues: PaintEconomyIssue[]): void {
  const source = questSource(tx)
  if (!source || periodIds(tx.earnedAt ?? tx.timestamp)[source.period] !== source.id) { issues.push('quest-source'); return }
  const { total, negative } = rewardDelta(tx)
  if (total !== rewardCans(source.period, source.reward) || negative) issues.push('quest-amount')
  if (source.period === 'weekly') {
    const palette: readonly string[] = CAR_PALETTE[featuredPaintCar(source.id)]
    if (PAINT_IDS.some(color => (tx.delta[color] ?? 0) !== 0 && !palette.includes(color))) issues.push('weekly-color')
  }
}

function addExpectedDrops(expected400: Record<typeof PAINT_IDS[number], number>, tx: PaintTransaction, source: NonNullable<ReturnType<typeof questSource>>): void {
  const featured = featuredPaintCar(periodIds(tx.earnedAt ?? tx.timestamp).weekly)
  const count = rewardCans(source.period, source.reward)
  const weekly = source.period === 'weekly'
  const cars = weekly ? [featured] : CAR_IDS
  for (const car of cars) {
    for (const color of CAR_PALETTE[car]) expected400[color] += count * (paintDropRate(car, color, featured) ?? 0) * (weekly ? 4 : 1)
  }
}

function assertSafeTotals(...inventories: PaintInventory[]): void {
  if (inventories.some(inventory => PAINT_IDS.some(color => !Number.isSafeInteger(inventory[color]))))
    throw new Error('Paint analytics count overflow.')
}

function accumulatePaintDelta(target: Record<typeof PAINT_IDS[number], number>, tx: PaintTransaction, direction: 1 | -1): void {
  for (const color of PAINT_IDS) target[color] += Math.max(0, direction * (tx.delta[color] ?? 0))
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
    const counts = accumulateTransaction(tx, defects, { earned, spent, expected400 })
    openings += counts.openings
    legacyOpenings += counts.legacyOpenings
    claims += counts.claims
    dailyClaims += counts.dailyClaims
    weeklyClaims += counts.weeklyClaims
    unlocks += counts.unlocks
  }
  assertSafeTotals(earned, spent, expected400)
  return { transactions: transactions.length, openings, legacyOpenings, claims, dailyClaims, weeklyClaims, unlocks, earned, spent, expected400, issues }
}

type PaintAccumulators = { earned: PaintInventory; spent: PaintInventory; expected400: PaintInventory }
type PaintCounts = { openings: number; legacyOpenings: number; claims: number; dailyClaims: number; weeklyClaims: number; unlocks: number }

function accumulateTransaction(tx: PaintTransaction, defects: readonly PaintEconomyIssue[], totals: PaintAccumulators): PaintCounts {
  const counts: PaintCounts = { openings: 0, legacyOpenings: 0, claims: 0, dailyClaims: 0, weeklyClaims: 0, unlocks: 0 }
  if (tx.type === 'opening-balance') {
    counts.openings = 1
    counts.legacyOpenings = Number(Boolean(tx.legacyImported))
    return counts
  }
  if (tx.type === 'paint-purchase') {
    counts.unlocks = 1
    accumulatePaintDelta(totals.spent, tx, -1)
    return counts
  }
  if (isNonQuestReward(tx.type)) return counts
  counts.claims = 1
  accumulatePaintDelta(totals.earned, tx, 1)
  const source = questSource(tx)
  if (!source) return counts
  if (source.period === 'weekly') counts.weeklyClaims = 1
  else counts.dailyClaims = 1
  if (!defects.length) addExpectedDrops(totals.expected400, tx, source)
  return counts
}

function isNonQuestReward(type: PaintTransaction['type']): boolean {
  return type === 'shop-sale' || type === 'live-event-reward' || type === 'inbox-gift' || type === 'paint-conversion' || type === 'driver-level-reward'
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

function reconstructPaintInventory(inventory: PaintInventory, remaining: Record<typeof PAINT_IDS[number], bigint>): PaintInventory | null {
  const values = PAINT_IDS.map(color => BigInt(inventory[color]) - remaining[color])
  if (!values.every(value => value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER))) return null
  return Object.fromEntries(PAINT_IDS.map((color, index) => [color, Number(values[index])])) as PaintInventory
}

function reverseWalletDelta(remaining: Record<typeof PAINT_IDS[number], bigint>, tx: PaintTransaction): number {
  let negative = 0
  for (const color of PAINT_IDS) {
    remaining[color] -= BigInt(tx.delta[color] ?? 0)
    if (remaining[color] < 0n) negative++
  }
  return negative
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
    negativeHistoricalBalances += reverseWalletDelta(remaining, tx)
  }
  const complete = next === 0 && openingAt !== undefined
  const mismatchedColors = complete ? PAINT_IDS.filter(color => remaining[color] !== 0n) : []
  const reconstructed = complete ? reconstructPaintInventory(inventory, remaining) : null
  const totals = summarizePaintEconomy(transactions)
  const matches = complete && !sequenceErrors && !negativeHistoricalBalances && !mismatchedColors.length && !Object.keys(totals.issues).length && totals.openings === 1
  const meanUnlockAgeMs = matches ? meanUnlockAge(openingAt, purchaseTimes) : null
  return { complete, matches, scanned: transactions.length, snapshotSequence: sequence,
    remainingBefore: next > 0 ? next + 1 : null, sequenceErrors, negativeHistoricalBalances,
    mismatchedColors, reconstructed, totals, meanUnlockAgeMs }
}
