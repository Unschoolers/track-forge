import type { CarId } from '../carId.js'
import { addRandomCans, createPaintInventory, featuredPaintCar, paintTotal, type PaintInventory, type PaintGarage } from './carPaint.js'

import { QUEST_KINDS, type QuestKind } from './questKinds.js'
export { QUEST_KINDS, type QuestKind } from './questKinds.js'
export type QuestPeriod = 'daily' | 'weekly'
export type QuestReward = QuestKind | 'bonus'
export const QUEST_REWARDS = [...QUEST_KINDS, 'bonus'] as const
export type QuestCounts = Readonly<Record<QuestKind, number>>

export const QUEST_RULES = {
  build: { label: 'Build a track', daily: { target: 1, reward: 10 }, weekly: { target: 3, reward: 25 } },
  finish: { label: 'Finish races or score in verified Drift', daily: { target: 3, reward: 5 }, weekly: { target: 15, reward: 25 } },
  win: { label: 'Win races or meet a verified Drift target', daily: { target: 1, reward: 10 }, weekly: { target: 5, reward: 25 } },
  multiplayer: { label: 'Finish multiplayer races or friend challenges', daily: { target: 1, reward: 10 }, weekly: { target: 3, reward: 25 } },
  ghost: { label: 'Beat a ghost or improve a verified Drift best', daily: { target: 1, reward: 10 }, weekly: { target: 3, reward: 25 } },
} as const satisfies Record<QuestKind, { label: string; daily: { target: number; reward: number }; weekly: { target: number; reward: number } }>
export const QUEST_COMPLETION_BONUS = 10
const DAY_MS = 86_400_000

export interface QuestProgress {
  readonly id: number
  readonly counts: QuestCounts
  readonly builtTracks: readonly string[]
  readonly claimed: readonly QuestReward[]
}

export interface QuestLedger {
  readonly version: 3
  readonly balance: number
  readonly inventory: PaintInventory
  readonly paintGarage?: PaintGarage
  readonly daily: QuestProgress
  readonly weekly: QuestProgress
}

export interface QuestClaim {
  readonly period: QuestPeriod
  readonly periodId: number
  readonly reward: QuestReward
}

export type QuestEvent =
  | { readonly kind: 'build'; readonly trackId: string }
  | { readonly kind: 'race'; readonly car?: CarId; readonly activities: readonly Exclude<QuestKind, 'build'>[] }

export function periodIds(now: number): Record<QuestPeriod, number> {
  const day = Math.floor(now / DAY_MS)
  return { daily: day, weekly: day - ((day + 3) % 7 + 7) % 7 }
}

function emptyPeriod(id: number): QuestProgress {
  return { id, counts: { build: 0, finish: 0, win: 0, multiplayer: 0, ghost: 0 }, builtTracks: [], claimed: [] }
}

export function newQuestLedger(now: number): QuestLedger {
  const ids = periodIds(now)
  return { version: 3, balance: 0, inventory: createPaintInventory(), daily: emptyPeriod(ids.daily), weekly: emptyPeriod(ids.weekly) }
}

export function refreshQuestLedger(ledger: QuestLedger, now: number): QuestLedger {
  const ids = periodIds(now)
  const daily = ids.daily > ledger.daily.id ? emptyPeriod(ids.daily) : ledger.daily
  const weekly = ids.weekly > ledger.weekly.id ? emptyPeriod(ids.weekly) : ledger.weekly
  return daily === ledger.daily && weekly === ledger.weekly ? ledger : { ...ledger, daily, weekly }
}

export function completedQuests(progress: Pick<QuestProgress, 'counts'>, period: QuestPeriod): number {
  return QUEST_KINDS.filter(kind => progress.counts[kind] === QUEST_RULES[kind][period].target).length
}

export function isRewardComplete(progress: Pick<QuestProgress, 'counts'>, period: QuestPeriod, reward: QuestReward): boolean {
  return reward === 'bonus' ? completedQuests(progress, period) === QUEST_KINDS.length :
    progress.counts[reward] === QUEST_RULES[reward][period].target
}

export function claimableRewards(progress: QuestProgress, period: QuestPeriod): QuestReward[] {
  return QUEST_REWARDS.filter(reward => isRewardComplete(progress, period, reward) && !progress.claimed.includes(reward))
}

export function pendingQuestRewards(ledger: QuestLedger): number {
  return claimableRewards(ledger.daily, 'daily').length + claimableRewards(ledger.weekly, 'weekly').length
}

export function rewardCans(period: QuestPeriod, reward: QuestReward): number {
  return reward === 'bonus' ? QUEST_COMPLETION_BONUS : QUEST_RULES[reward][period].reward
}

/** Reject stale controls from an earlier period and duplicate claims. */
export function claimQuestReward(ledger: QuestLedger, now: number, claim: QuestClaim, random: () => number = Math.random, featured = featuredPaintCar(periodIds(now).weekly)): QuestLedger {
  const ids = periodIds(now)
  if (ids.daily < ledger.daily.id || ids.weekly < ledger.weekly.id) return ledger
  const current = refreshQuestLedger(ledger, now)
  if (claim.period !== 'daily' && claim.period !== 'weekly') return current
  const progress = current[claim.period]
  if (claim.periodId !== progress.id || !claimableRewards(progress, claim.period).includes(claim.reward)) return current
  const count = rewardCans(claim.period, claim.reward)
  if (current.balance > Number.MAX_SAFE_INTEGER - count) throw new Error('Inventory limit reached')
  const inventory = addRandomCans(current.inventory, count, random, featured, claim.period === 'weekly')
  return { ...current, inventory, balance: paintTotal(inventory),
    [claim.period]: { ...progress, claimed: [...progress.claimed, claim.reward] } }
}

function advancePeriod(progress: QuestProgress, period: QuestPeriod, event: QuestEvent): QuestProgress {
  if (event.kind === 'build' && progress.builtTracks.includes(event.trackId)) return progress
  const kinds: readonly QuestKind[] = event.kind === 'build' ? ['build'] : event.activities
  const counts = { ...progress.counts }
  let changed = false
  for (const kind of new Set(kinds)) {
    if (counts[kind] >= QUEST_RULES[kind][period].target) continue
    counts[kind] += 1
    changed = true
  }
  return changed ? { ...progress, counts,
    builtTracks: event.kind === 'build' ? [...progress.builtTracks, event.trackId] : progress.builtTracks } : progress
}

/** A delayed verified event can only advance its still-current periods.
 * Ordinary local/casual activities keep the existing current-time behavior. */
export function advanceQuests(ledger: QuestLedger, now: number, event: QuestEvent, occurredAt = now): QuestLedger {
  const ids = periodIds(now)
  if (ids.daily < ledger.daily.id || ids.weekly < ledger.weekly.id || occurredAt > now) return ledger
  const occurred = periodIds(occurredAt)
  const current = refreshQuestLedger(ledger, now)
  const daily = occurred.daily === ids.daily ? advancePeriod(current.daily, 'daily', event) : current.daily
  const weekly = occurred.weekly === ids.weekly ? advancePeriod(current.weekly, 'weekly', event) : current.weekly
  return daily === current.daily && weekly === current.weekly ? current : { ...current, daily, weekly }
}
