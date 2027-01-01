export type QuestPeriod = 'daily' | 'weekly'
export const QUEST_KINDS = ['build', 'finish', 'win', 'multiplayer', 'ghost'] as const
export type QuestKind = typeof QUEST_KINDS[number]
