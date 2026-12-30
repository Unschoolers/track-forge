import type { PlaygroundRules, PlaygroundProgress } from './model'

const FUSE_DECIMALS = 2
export const DISTANCE_DECIMALS = 2

export function previewSummary(rules: PlaygroundRules, result: PlaygroundProgress): string {
  if (result.outcome === 'water') return 'In the water. Try again.'
  if (rules.kind === 'coin-rush') {
    const verdict = result.count === rules.coins.length ? 'All collected!' : 'Time’s up!'
    return `${verdict}  ${result.count} ${result.count === 1 ? 'coin' : 'coins'} collected`
  }
  if (result.outcome === 'timeout') return rules.kind === 'time-bomb' ? 'Boom! The fuse ran out.' : 'Time’s up. Try the ramp again.'
  if (result.distance !== undefined) {
    const verdict = result.outcome === 'complete' ? 'On target!' : 'Missed!'
    return `${verdict}  ${result.distance.toFixed(DISTANCE_DECIMALS)} units from center`
  }
  return `Defused!  ${result.remaining.toFixed(FUSE_DECIMALS)} s left`
}
