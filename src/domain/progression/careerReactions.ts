export const CAREER_REACTIONS = {
  seriously: { level: 5, label: 'Seriously?', columns: 3 },
  'brake-failure': { level: 10, label: 'Brake Failure', columns: 3 },
  overheated: { level: 15, label: 'Overheated', columns: 3 },
  frozen: { level: 20, label: 'Frozen', columns: 3 },
  'wiggly-toes': { level: 25, label: 'Wiggly Toes', columns: 3 },
  'speeding-police': { level: 30, label: 'Speeding Police', columns: 3 },
  'off-the-rails': { level: 35, label: 'Off the Rails', columns: 4 },
  'trash-talk': { level: 40, label: 'Trash Talk', columns: 4 },
} as const

export type CareerReaction = keyof typeof CAREER_REACTIONS
export function isCareerReactionId(value: unknown): value is CareerReaction {
  return typeof value === 'string' && Object.hasOwn(CAREER_REACTIONS, value)
}
