import type { PlaygroundLevel, PlaygroundProgress, PlaygroundRules } from './model'

export const ARCADE_BUILD = { car: 'blue', difficulty: 'normal', laps: 1, seed: 0 } as const
export const LEGACY_ARCADE_PROOF_VERSION = 1
export const BUILD_ARCADE_PROOF_VERSION = 2
export const COIN_FINISH_PROOF_VERSION = 3
export const COIN_DEADLINE_PROOF_VERSION = 4
export type ArcadeProofVersion = typeof LEGACY_ARCADE_PROOF_VERSION | typeof BUILD_ARCADE_PROOF_VERSION |
  typeof COIN_FINISH_PROOF_VERSION | typeof COIN_DEADLINE_PROOF_VERSION

export function arcadeProofVersion(level: PlaygroundLevel): ArcadeProofVersion {
  return level.rules.kind === 'coin-rush' ? COIN_DEADLINE_PROOF_VERSION : BUILD_ARCADE_PROOF_VERSION
}

export function scoreableArcadeRun(rules: PlaygroundRules, progress: PlaygroundProgress): boolean {
  if (progress.outcome === 'complete') return true
  return rules.kind === 'coin-rush' && progress.outcome === 'timeout' && progress.count > 0
}
