import { driverLevel, type DriverProgressSnapshot } from './driverXp.js'
import { isRaceReaction, type RaceReaction } from './trackChallenge.js'

export const DEFAULT_REACTION_LOADOUT = ['kiss', 'smile', 'cry', 'angry', 'skull', 'peace', 'cool', 'taunt'] as const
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
export function isCareerReaction(id: RaceReaction): id is CareerReaction {
  return Object.hasOwn(CAREER_REACTIONS, id)
}
export function reactionLabel(id: RaceReaction): string {
  return isCareerReaction(id) ? CAREER_REACTIONS[id].label : id.charAt(0).toUpperCase() + id.slice(1)
}
export type ReactionEntitlement = Pick<DriverProgressSnapshot, 'totalXp' | 'legacyReactionLevel'>

export function ownsReaction(id: RaceReaction, progress?: ReactionEntitlement): boolean {
  return !isCareerReaction(id) || Math.max(driverLevel(progress?.totalXp ?? 0).level, progress?.legacyReactionLevel ?? 0) >= CAREER_REACTIONS[id].level
}

export interface ReactionLoadoutPreference {
  readonly owner: string
  readonly ids: readonly RaceReaction[]
}

export function decodeReactionLoadout(value: unknown): ReactionLoadoutPreference | undefined {
  if (!value || typeof value !== 'object' || !('owner' in value) || !('ids' in value)) return undefined
  const { owner, ids } = value
  if (typeof owner !== 'string' || !owner || owner.length > 256 || !Array.isArray(ids) ||
      ids.length !== DEFAULT_REACTION_LOADOUT.length || !ids.every(isRaceReaction) ||
      new Set(ids).size !== ids.length) return undefined
  return { owner, ids: [...ids] }
}

/** Local preference is never an entitlement. Every read is filtered by current account XP and grandfathered unlocks. */
export function equippedReactions(preference: ReactionLoadoutPreference | undefined, owner: string | undefined, progress?: ReactionEntitlement): RaceReaction[] {
  if (!owner || preference?.owner !== owner) return [...DEFAULT_REACTION_LOADOUT]
  const decoded = decodeReactionLoadout(preference)
  if (!decoded) return [...DEFAULT_REACTION_LOADOUT]
  const available = DEFAULT_REACTION_LOADOUT.filter(id => !decoded.ids.includes(id))
  return decoded.ids.map(id => {
    if (ownsReaction(id, progress)) return id
    const fallback = available.shift()
    if (!fallback) throw new Error('Reaction loadout has no free replacement slot.')
    return fallback
  })
}

export function replaceReactionSlot(ids: readonly RaceReaction[], index: number, replacement: RaceReaction, progress: ReactionEntitlement): RaceReaction[] | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= ids.length || ids.length !== DEFAULT_REACTION_LOADOUT.length ||
      new Set(ids).size !== ids.length || !ids.every(isRaceReaction) || !ownsReaction(replacement, progress)) return undefined
  const next = [...ids]
  const previous = next[index]
  if (!previous) return undefined
  const existing = next.indexOf(replacement)
  if (existing >= 0) next[existing] = previous
  next[index] = replacement
  return next
}
