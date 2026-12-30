import type { PlaygroundRules, PlaygroundProgress } from '@/domain/playground/model'

export type GameKind = PlaygroundRules['kind']
export const GAMES = {
  'time-bomb': {
    name: 'Time Bomb', counter: 'GATES', icon: 'M9 2h6M12 2v3m5 2 2-2m-7 5v4l3 1M21 14a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
    help: 'Each gate adds time. Finish before the fuse runs out.',
  },
  'coin-rush': {
    name: 'Coin Rush', counter: 'COINS', icon: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6l4 6-4 6-4-6Z',
    help: 'Collect as many coins as you can in 60 seconds. Tap the map to add or remove a coin.',
  },
  'precision-jump': {
    name: 'Precision Jump', counter: 'TARGET', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 1v6m0 10v6M1 12h6m10 0h6m-11 0h.1',
    help: 'Tap to move the target. Your first landing after a ramp counts. Aim for the center.',
  },
} satisfies Record<GameKind, { name: string; counter: string; icon: string; help: string }>

const FUSE_DECIMALS = 2
export const DISTANCE_DECIMALS = 2

export function summary(rules: PlaygroundRules, result: PlaygroundProgress): string {
  if (result.outcome === 'water') return 'In the water. Try again.'
  if (rules.kind === 'coin-rush') {
    const verdict = result.outcome === 'complete' ? 'All collected!' : 'Time’s up!'
    return `${verdict}  ${result.count} / ${rules.coins.length} coins`
  }
  if (result.outcome === 'timeout') return rules.kind === 'time-bomb' ? 'Boom! The fuse ran out.' : 'Time’s up. Try the ramp again.'
  if (result.distance !== undefined) {
    const verdict = result.outcome === 'complete' ? 'On target!' : 'Missed!'
    return `${verdict}  ${result.distance.toFixed(DISTANCE_DECIMALS)} units from center`
  }
  return `Defused!  ${result.remaining.toFixed(FUSE_DECIMALS)} s left`
}
