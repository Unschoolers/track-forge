import { decodeCupSubmission, weeklyCup, isWeeklyCupId, type CupSubmission } from '../race/cupLeaderboard.js'

export interface WeeklyRewardSubmission {
  readonly run: CupSubmission
  readonly completedAt: number
}
export function decodeWeeklyRewardSubmission(value: unknown): WeeklyRewardSubmission | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const run = decodeCupSubmission(raw.run)
  if (!run || run.board !== 'weekly-v1' || !isWeeklyCupId(run.week) ||
      typeof raw.completedAt !== 'number' || !Number.isSafeInteger(raw.completedAt)) return undefined
  const week = weeklyCup(run.week)
  if (raw.completedAt < week.startsAt || raw.completedAt >= week.endsAt) return undefined
  return { run, completedAt: raw.completedAt }
}
export interface RewardIntegrity {
  readonly recovered: number
  readonly failed: number
  readonly sampled: number
  readonly complete: boolean
  readonly pending: number
  readonly pendingMore: boolean
  readonly audited: boolean
  readonly missingReceipts: number | null
  readonly missingOutfits: number | null
  readonly inventoryRevision: number | null
  readonly currentQuestEntitlements: number
  readonly completedSeasonal: number
  readonly recent: readonly {
    readonly id: string
    readonly source: 'weekly-cup' | 'quest'
    readonly status: 'pending' | 'granted'
    readonly recordedAt: number
    readonly grantedAt: number | null
    readonly attempts: number
    readonly lastFailure: 'conflict' | 'unavailable' | null
    readonly label: string
  }[]
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function decodeRewardIntegrityEntry(entry: unknown): RewardIntegrity['recent'][number] | undefined {
  if (!object(entry) || typeof entry.id !== 'string' || entry.id.length > 128 || !entry.id.startsWith('reward:') ||
    (entry.source !== 'weekly-cup' && entry.source !== 'quest') ||
    (entry.status !== 'pending' && entry.status !== 'granted') || !count(entry.recordedAt) ||
    (entry.status === 'granted' ? !count(entry.grantedAt) : entry.grantedAt !== null) ||
    !count(entry.attempts) || (entry.lastFailure !== null && entry.lastFailure !== 'conflict' && entry.lastFailure !== 'unavailable') ||
    typeof entry.label !== 'string' || entry.label.length > 128) return undefined
  return { id: entry.id, source: entry.source, status: entry.status, recordedAt: entry.recordedAt,
    grantedAt: entry.grantedAt as number | null, attempts: entry.attempts, lastFailure: entry.lastFailure, label: entry.label }
}

export function decodeRewardIntegrity(value: unknown): RewardIntegrity | undefined {
  if (!object(value) || !count(value.recovered) || !count(value.failed) || !count(value.sampled) || value.sampled > 25 ||
      !count(value.pending) || value.pending > 25 || typeof value.audited !== 'boolean' ||
      (value.audited ? (!count(value.missingReceipts) || !count(value.missingOutfits)) : (value.missingReceipts !== null || value.missingOutfits !== null)) ||
      (value.inventoryRevision !== null && !count(value.inventoryRevision)) ||
      !count(value.currentQuestEntitlements) || !count(value.completedSeasonal) ||
      typeof value.complete !== 'boolean' || typeof value.pendingMore !== 'boolean' ||
      !Array.isArray(value.recent) || value.recent.length !== value.sampled) return undefined
  const recent: RewardIntegrity['recent'][number][] = []
  for (const raw of value.recent as unknown[]) {
    const entry = decodeRewardIntegrityEntry(raw)
    if (!entry) return undefined
    recent.push(entry)
  }
  return { recovered: value.recovered, failed: value.failed, sampled: value.sampled, complete: value.complete, pending: value.pending,
    pendingMore: value.pendingMore, audited: value.audited, missingReceipts: value.missingReceipts as number | null,
    missingOutfits: value.missingOutfits as number | null, inventoryRevision: value.inventoryRevision,
    currentQuestEntitlements: value.currentQuestEntitlements, completedSeasonal: value.completedSeasonal, recent }
}
