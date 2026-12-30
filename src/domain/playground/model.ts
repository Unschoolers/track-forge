import type { Track, Vector2 } from '@/domain/model'
import type { RaceStep } from '@/domain/race/raceEngine'

export const COIN_RADIUS = 26
export const TARGET_RADIUS = 80
export const PLAYGROUND_SECONDS = 60
export const PLAYGROUND_TIME_LIMIT = { min: 1, max: 300 } as const
export const MAX_COINS = 64
export const FUSE = { min: 5, max: 120, initial: 20, bonus: 5, maxBonus: 30 } as const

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
  | { readonly kind: 'coin-rush'; readonly seconds?: number; readonly coins: readonly Vector2[] }
  | { readonly kind: 'precision-jump'; readonly seconds?: number; readonly target: Vector2 }

export interface PlaygroundLevel {
  readonly track: Track
  readonly rules: PlaygroundRules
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
