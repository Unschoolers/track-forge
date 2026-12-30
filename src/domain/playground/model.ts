import type { Track, Vector2 } from '@/domain/model'
import type { RaceStep } from '@/domain/race/raceEngine'

export const COIN_RADIUS = 26
export const TARGET_RADIUS = 80
export const PLAYGROUND_SECONDS = 60
export const MAX_COINS = 64
export const FUSE = { min: 5, max: 120, initial: 20, bonus: 5, maxBonus: 30 } as const

export type PlaygroundRules =
  | { readonly kind: 'time-bomb'; readonly seconds: number; readonly bonus: number }
  | { readonly kind: 'coin-rush'; readonly coins: readonly Vector2[] }
  | { readonly kind: 'precision-jump'; readonly target: Vector2 }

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
