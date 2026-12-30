import { MIN_SCENERY_SCALE, MAX_SCENERY_SCALE } from '@/domain/track/sceneryTransform'
import type { Track, Vector2 } from '@/domain/model'
import type { RaceStep } from '@/domain/race/raceEngine'

export const COIN_RADIUS = 26
export const TARGET_RADIUS = 80
export const PLAYGROUND_SECONDS = 60
export const PLAYGROUND_TIME_LIMIT = { min: 1, max: 300 } as const
export const MAX_COINS = 64
export const FUSE = { min: 5, max: 120, initial: 20, bonus: 5, maxBonus: 30 } as const
export const OBJECTIVE_SCALE = { min: MIN_SCENERY_SCALE, max: MAX_SCENERY_SCALE } as const

export interface ObjectivePoint extends Vector2 {
  readonly scale?: number
}

export function coinRadius(coin: ObjectivePoint): number {
  return COIN_RADIUS * (coin.scale ?? 1)
}

export function targetRadius(target: ObjectivePoint): number {
  return TARGET_RADIUS * (target.scale ?? 1)
}

export interface TimeBombRules {
  readonly kind: 'time-bomb'
  readonly seconds: number
  /** Uniform grant on older courses and the default for newly added gates. */
  readonly bonus: number
  /** One grant per checkpoint in driving order. The finish never grants time. */
  readonly gateSeconds?: readonly number[]
}

export function totalFuse(rules: TimeBombRules, checkpoints: number): number {
  return rules.seconds + (rules.gateSeconds?.reduce((total, value) => total + value, 0) ?? checkpoints * rules.bonus)
}

export type PlaygroundRules =
  | TimeBombRules
  | { readonly kind: 'coin-rush'; readonly seconds?: number; readonly coins: readonly ObjectivePoint[] }
  | { readonly kind: 'precision-jump'; readonly seconds?: number; readonly target: ObjectivePoint; readonly unplaced?: true }

export interface PlaygroundLevel {
  readonly track: Track
  readonly rules: PlaygroundRules
}

// Check the authored track before preparation adds a temporary spawn strip to an empty draft.
export function hasCoinFinish({ rules, track }: PlaygroundLevel): boolean {
  return rules.kind === 'coin-rush' && track.routeKind === 'point-to-point' && track.points.length > 0
}

export interface PlaygroundProgress {
  readonly remaining: number
  readonly count: number
  readonly collected: ReadonlySet<number>
  readonly outcome?: 'complete' | 'timeout' | 'water' | 'miss' | undefined
  readonly distance?: number | undefined
}

/** One attempt, owned by an editor preview. Never part of a persisted track or replay. */
export interface PlaygroundRun {
  readonly rules: PlaygroundRules
  readonly step: RaceStep
  reset(): void
  read(): PlaygroundProgress
}
