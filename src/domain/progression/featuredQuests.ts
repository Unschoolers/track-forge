import { CAR_IDS, type CarId } from '../carId.js'
import { ARCADE_KINDS, isArcadeKind, type ArcadeKind } from '../playground/arcade.js'
import { DRIFT_HUNTER_TARGET, type DriftQuestEvidence } from '../race/driftQuestFacts.js'
import type { QuestPeriod } from './questKinds.js'

export const ARCADE_COIN_PERCENT = 70
export const ARCADE_FUSE_SECONDS = 1
export const FEATURED_QUESTS = ['drift', 'arcade'] as const
export type FeaturedQuest = typeof FEATURED_QUESTS[number]

export const FEATURED_RULES = {
  drift: { label: 'Drift Hunter', daily: { target: 1, reward: 10 }, weekly: { target: DRIFT_HUNTER_TARGET, reward: 25 } },
  arcade: { label: 'Arcade Triathlon', daily: { target: 1, reward: 10 }, weekly: { target: ARCADE_KINDS.length, reward: 25 } },
}

/** Kept outside the five legacy counts and claims so older clients can still load inventory. */
export interface FeaturedProgress {
  readonly drift?: number
  readonly medals?: readonly ArcadeKind[]
  readonly claimed?: readonly FeaturedQuest[]
}

export interface ArcadeQuestEvidence {
  readonly kind: ArcadeKind
  readonly medal: boolean
}

export type FeaturedEvent =
  | { readonly kind: 'drift'; readonly evidence: DriftQuestEvidence; readonly car: CarId; readonly improved: boolean }
  | { readonly kind: 'arcade'; readonly evidence: ArcadeQuestEvidence }

const DRIFT_GOALS = ['clean', 'skill', 'best', 'car'] as const

function rotate<T>(values: readonly T[], day: number): T {
  const value = values[((day % values.length) + values.length) % values.length]
  if (value === undefined) throw new Error('Missing quest rotation.')
  return value
}

export function dailyDriftGoal(day: number) {
  return { goal: rotate(DRIFT_GOALS, day), car: rotate(CAR_IDS, Math.floor(day / DRIFT_GOALS.length)) }
}

export function dailyArcadeGame(day: number): ArcadeKind {
  return rotate(ARCADE_KINDS, day)
}

function qualifiesDailyDrift(day: number, event: Extract<FeaturedEvent, { kind: 'drift' }>): boolean {
  const { goal, car } = dailyDriftGoal(day)
  switch (goal) {
    case 'clean': return event.evidence.clean
    case 'skill': return event.evidence.skill
    case 'best': return event.improved
    case 'car': return event.car === car
  }
}

export function featuredCount(progress: FeaturedProgress | undefined, kind: FeaturedQuest): number {
  return kind === 'drift' ? progress?.drift ?? 0 : progress?.medals?.length ?? 0
}

export function advanceFeatured(progress: FeaturedProgress | undefined, period: QuestPeriod, id: number, event: FeaturedEvent) {
  if (event.kind === 'arcade') {
    const { kind, medal } = event.evidence
    const medals = progress?.medals ?? []
    if (!medal || medals.includes(kind) || (period === 'daily' && kind !== dailyArcadeGame(id))) return progress
    return { ...progress, medals: [...medals, kind] }
  }
  const points = period === 'weekly' ? event.evidence.hunterPoints : Number(qualifiesDailyDrift(id, event))
  const before = progress?.drift ?? 0
  const drift = Math.min(before + points, FEATURED_RULES.drift[period].target)
  return drift === before ? progress : { ...progress, drift }
}

function validMedals(value: unknown, period: QuestPeriod, id: number): value is ArcadeKind[] | undefined {
  if (value === undefined) return true
  return Array.isArray(value) && value.length <= FEATURED_RULES.arcade[period].target &&
    new Set(value).size === value.length && value.every(game => isArcadeKind(game) &&
      (period === 'weekly' || game === dailyArcadeGame(id)))
}

function validClaims(value: unknown, progress: FeaturedProgress, period: QuestPeriod): boolean {
  if (value === undefined) return true
  return Array.isArray(value) && value.length <= FEATURED_QUESTS.length && new Set(value).size === value.length &&
    value.every(key => FEATURED_QUESTS.some(kind => key === kind && featuredCount(progress, kind) === FEATURED_RULES[kind][period].target))
}

function validDriftCount(value: unknown, period: QuestPeriod): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= FEATURED_RULES.drift[period].target
}

export function validFeaturedProgress(value: unknown, period: QuestPeriod, id: number): value is FeaturedProgress | undefined {
  if (value === undefined) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const drift = 'drift' in value ? value.drift : 0
  const medals = 'medals' in value ? value.medals : undefined
  if (!validDriftCount(drift, period) || !validMedals(medals, period, id)) return false
  return !('claimed' in value) || validClaims(value.claimed, { drift, medals: medals ?? [] }, period)
}
