import type { PlaygroundRules } from '@/domain/playground/model'

export type GameKind = PlaygroundRules['kind']
export const GAMES = {
  'time-bomb': {
    name: 'Time Bomb', counter: 'GATES', icon: 'M9 2h6M12 2v3m5 2 2-2m-7 5v4l3 1M21 14a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  },
  'coin-rush': {
    name: 'Coin Rush', counter: 'COINS', icon: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6l4 6-4 6-4-6Z',
  },
  'precision-jump': {
    name: 'Precision Jump', counter: 'TARGET', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 1v6m0 10v6M1 12h6m10 0h6m-11 0h.1',
  },
} satisfies Record<GameKind, { name: string; counter: string; icon: string }>

export { DISTANCE_DECIMALS, previewSummary as summary } from '@/domain/playground/summary'
