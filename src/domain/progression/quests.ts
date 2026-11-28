import type { PaintGarage } from '@/domain/progression/carPaint'

export const QUEST_KINDS = ['build', 'finish', 'win', 'multiplayer', 'ghost'] as const
export type QuestKind = typeof QUEST_KINDS[number]
export type QuestPeriod = 'daily' | 'weekly'
export type QuestCounts = Readonly<Record<QuestKind, number>>

export const QUEST_RULES = {
  build: { label: 'Build a track', daily: { target: 1, reward: 2 }, weekly: { target: 3, reward: 5 } },
  finish: { label: 'Finish races', daily: { target: 3, reward: 1 }, weekly: { target: 15, reward: 5 } },
  win: { label: 'Win races', daily: { target: 1, reward: 2 }, weekly: { target: 5, reward: 5 } },
  multiplayer: { label: 'Finish multiplayer races', daily: { target: 1, reward: 2 }, weekly: { target: 3, reward: 5 } },
  ghost: { label: 'Beat a ghost', daily: { target: 1, reward: 2 }, weekly: { target: 3, reward: 5 } },
} as const satisfies Record<QuestKind, { label: string; daily: { target: number; reward: number }; weekly: { target: number; reward: number } }>
export const QUEST_COMPLETION_BONUS = 2
const DAY_MS = 86_400_000

export interface QuestProgress {
  readonly id: number
  readonly counts: QuestCounts
  readonly builtTracks: readonly string[]
}

export interface QuestLedger {
  readonly version: 1
  readonly balance: number
  readonly paintGarage?: PaintGarage
  readonly daily: QuestProgress
  readonly weekly: QuestProgress
}

export type QuestEvent =
  | { readonly kind: 'build'; readonly trackId: string }
  | { readonly kind: 'race'; readonly activities: readonly Exclude<QuestKind, 'build'>[] }

export function periodIds(now: number): Record<QuestPeriod, number> {
  const day = Math.floor(now / DAY_MS)
  // 1970-01-01 was Thursday. The weekly ID is the UTC Monday's day number.
  return { daily: day, weekly: day - ((day + 3) % 7 + 7) % 7 }
}

function emptyPeriod(id: number): QuestProgress {
  return { id, counts: { build: 0, finish: 0, win: 0, multiplayer: 0, ghost: 0 }, builtTracks: [] }
}

export function newQuestLedger(now: number): QuestLedger {
  const ids = periodIds(now)
  return { version: 1, balance: 0, daily: emptyPeriod(ids.daily), weekly: emptyPeriod(ids.weekly) }
}

export function refreshQuestLedger(ledger: QuestLedger, now: number): QuestLedger {
  const ids = periodIds(now)
  const daily = ids.daily > ledger.daily.id ? emptyPeriod(ids.daily) : ledger.daily
  const weekly = ids.weekly > ledger.weekly.id ? emptyPeriod(ids.weekly) : ledger.weekly
  return daily === ledger.daily && weekly === ledger.weekly ? ledger : { ...ledger, daily, weekly }
}

export function completedQuests(progress: QuestProgress, period: QuestPeriod): number {
  return QUEST_KINDS.filter(kind => progress.counts[kind] === QUEST_RULES[kind][period].target).length
}

function advancePeriod(progress: QuestProgress, period: QuestPeriod, event: QuestEvent): { progress: QuestProgress; reward: number } {
  if (event.kind === 'build' && progress.builtTracks.includes(event.trackId)) return { progress, reward: 0 }
  const kinds: readonly QuestKind[] = event.kind === 'build' ? ['build'] : event.activities
  const counts = { ...progress.counts }
  let reward = 0
  let changed = false
  for (const kind of new Set(kinds)) {
    const rule = QUEST_RULES[kind][period]
    if (counts[kind] >= rule.target) continue
    counts[kind] += 1
    changed = true
    if (counts[kind] === rule.target) reward += rule.reward
  }
  if (!changed) return { progress, reward }
  const next = {
    ...progress, counts,
    builtTracks: event.kind === 'build' ? [...progress.builtTracks, event.trackId] : progress.builtTracks,
  }
  if (completedQuests(progress, period) < QUEST_KINDS.length && completedQuests(next, period) === QUEST_KINDS.length) {
    reward += QUEST_COMPLETION_BONUS
  }
  return { progress: next, reward }
}

export function advanceQuests(ledger: QuestLedger, now: number, event: QuestEvent): QuestLedger {
  const ids = periodIds(now)
  // Never roll the saved ledger backwards on a changed device clock.
  if (ids.daily < ledger.daily.id || ids.weekly < ledger.weekly.id) return ledger
  const current = refreshQuestLedger(ledger, now)
  const daily = advancePeriod(current.daily, 'daily', event)
  const weekly = advancePeriod(current.weekly, 'weekly', event)
  if (daily.progress === current.daily && weekly.progress === current.weekly) return current
  return { ...current, daily: daily.progress, weekly: weekly.progress, balance: current.balance + daily.reward + weekly.reward }
}
