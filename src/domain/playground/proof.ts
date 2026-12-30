import type { PlaygroundProgress, PlaygroundRules } from './model'

export const ARCADE_BUILD = { car: 'blue', difficulty: 'normal', laps: 1, seed: 0 } as const
export const ARCADE_PROOF_VERSION = 1

export function scoreableArcadeRun(rules: PlaygroundRules, progress: PlaygroundProgress): boolean {
  if (progress.outcome === 'complete') return true
  return rules.kind === 'coin-rush' && progress.outcome === 'timeout' && progress.count > 0
}
