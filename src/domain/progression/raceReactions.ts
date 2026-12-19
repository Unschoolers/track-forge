import { CAREER_REACTIONS } from './careerReactions.js'
import type { ForgeReward } from './forgePass.js'

type ForgeReaction = Extract<ForgeReward, { kind: 'reaction' }>['id']
export const FORGE_REACTIONS = {
  'happy-santa': { label: 'Happy Santa', columns: 3, gifting: 'not-giftable' },
  'cheeky-snowman': { label: 'Cheeky Snowman', columns: 3, gifting: 'not-giftable' },
} as const satisfies Record<ForgeReaction, { label: string; columns: number; gifting: 'not-giftable' }>

export const REACTION_GRIDS = { ...CAREER_REACTIONS, ...FORGE_REACTIONS }
export function isGridReaction(id: RaceReaction): id is keyof typeof REACTION_GRIDS {
  return Object.hasOwn(REACTION_GRIDS, id)
}

export const RACE_REACTIONS = { kiss: '😘', smile: '😀', cry: '😭', angry: '😡', skull: '💀', peace: '✌️', cool: '😎', taunt: '😜',
  seriously: '😒', 'brake-failure': '😱', overheated: '🥵', frozen: '🥶', 'wiggly-toes': '👣',
  'speeding-police': '🚨', 'off-the-rails': '🛤️', 'trash-talk': '📢', 'happy-santa': '🎅', 'cheeky-snowman': '⛄' } as const
export type RaceReaction = keyof typeof RACE_REACTIONS
export function isRaceReaction(value: unknown): value is RaceReaction {
  return typeof value === 'string' && Object.hasOwn(RACE_REACTIONS, value)
}
