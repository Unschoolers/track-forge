export const RACE_REACTIONS = { kiss: '😘', smile: '😀', cry: '😭', angry: '😡', skull: '💀', peace: '✌️', cool: '😎', taunt: '😜',
  seriously: '😒', 'brake-failure': '😱', overheated: '🥵', frozen: '🥶', 'wiggly-toes': '👣',
  'speeding-police': '🚨', 'off-the-rails': '🛤️', 'trash-talk': '📢' } as const
export type RaceReaction = keyof typeof RACE_REACTIONS
export function isRaceReaction(value: unknown): value is RaceReaction {
  return typeof value === 'string' && Object.hasOwn(RACE_REACTIONS, value)
}
