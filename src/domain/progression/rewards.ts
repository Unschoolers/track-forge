import { decodeCupSubmission, weeklyCup, isWeeklyCupId, type CupSubmission } from '../race/cupLeaderboard.js'

export interface WeeklyRewardSubmission {
  readonly run: CupSubmission
  readonly completedAt: number
}
export function decodeWeeklyRewardSubmission(value: unknown): WeeklyRewardSubmission | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const run = decodeCupSubmission(raw.run)
  if (run?.board !== 'weekly-v1' || !isWeeklyCupId(run.week) ||
      typeof raw.completedAt !== 'number' || !Number.isSafeInteger(raw.completedAt)) return undefined
  const week = weeklyCup(run.week)
  if (raw.completedAt < week.startsAt || raw.completedAt >= week.endsAt) return undefined
  return { run, completedAt: raw.completedAt }
}
export interface CupFinalization {
  readonly weeks: readonly number[]
  readonly more: boolean
}

export function hasPendingCupFinalization(value: CupFinalization | undefined): boolean {
  return Boolean(value && (value.weeks.length > 0 || value.more))
}

export interface RewardIntegrity {
  readonly cupFinalization?: CupFinalization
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
function count(value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum
}

function decodeAuditCounts(audited: boolean, missingReceipts: unknown, missingOutfits: unknown):
  Pick<RewardIntegrity, 'audited' | 'missingReceipts' | 'missingOutfits'> | undefined {
  if (audited) {
    if (!count(missingReceipts) || !count(missingOutfits)) return undefined
    return { audited, missingReceipts, missingOutfits }
  }
  if (missingReceipts !== null || missingOutfits !== null) return undefined
  return { audited, missingReceipts, missingOutfits }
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

function decodeCupFinalization(value: unknown): CupFinalization | undefined {
  if (!object(value) || !Array.isArray(value.weeks) || value.weeks.length > 25 ||
      !value.weeks.every(isWeeklyCupId) || new Set(value.weeks).size !== value.weeks.length ||
      typeof value.more !== 'boolean') return undefined
  return { weeks: value.weeks, more: value.more }
}

function decodeRewardIntegrityEntries(values: readonly unknown[]): RewardIntegrity['recent'] | undefined {
  const recent: RewardIntegrity['recent'][number][] = []
  for (const raw of values) {
    const entry = decodeRewardIntegrityEntry(raw)
    if (!entry) return undefined
    recent.push(entry)
  }
  return recent
}

export function decodeRewardIntegrity(value: unknown): RewardIntegrity | undefined {
  if (!object(value) || !count(value.recovered) || !count(value.failed) || !count(value.sampled, 25) ||
      !count(value.pending, 25) || typeof value.audited !== 'boolean' ||
      (value.inventoryRevision !== null && !count(value.inventoryRevision)) ||
      !count(value.currentQuestEntitlements) || !count(value.completedSeasonal) ||
      typeof value.complete !== 'boolean' || typeof value.pendingMore !== 'boolean' ||
      !Array.isArray(value.recent) || value.recent.length !== value.sampled) return undefined
  const audit = decodeAuditCounts(value.audited, value.missingReceipts, value.missingOutfits)
  const cupFinalization = decodeCupFinalization(value.cupFinalization)
  if (value.cupFinalization !== undefined && !cupFinalization) return undefined
  if (!audit) return undefined
  const recent = decodeRewardIntegrityEntries(value.recent)
  if (!recent) return undefined
  return { recovered: value.recovered, failed: value.failed, sampled: value.sampled, complete: value.complete, pending: value.pending,
    pendingMore: value.pendingMore, ...audit, inventoryRevision: value.inventoryRevision,
    currentQuestEntitlements: value.currentQuestEntitlements, completedSeasonal: value.completedSeasonal, recent,
    ...(cupFinalization ? { cupFinalization } : {}) }
}
