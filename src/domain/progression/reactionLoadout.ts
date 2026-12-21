import { driverLevel, type DriverProgressSnapshot } from './driverXp.js'
import { isGridReaction, isRaceReaction, REACTION_GRIDS, type RaceReaction } from './raceReactions.js'
import { FORGE_LANES, forgeLevel, forgeReward, type ForgeProgress } from './forgePass.js'
import type { SeasonPass } from './seasonProgress.js'
import { winterSeason, type SeasonDefinition } from './seasonDefinition.js'
import { CAREER_REACTIONS, isCareerReactionId, type CareerReaction } from './careerReactions.js'

export { CAREER_REACTIONS, type CareerReaction } from './careerReactions.js'

export const DEFAULT_REACTION_LOADOUT = ['kiss', 'smile', 'cry', 'angry', 'skull', 'peace', 'cool', 'taunt'] as const
export function isCareerReaction(id: RaceReaction): id is CareerReaction {
  return isCareerReactionId(id)
}
export function reactionLabel(id: RaceReaction): string {
  return isGridReaction(id) ? REACTION_GRIDS[id].label : id.charAt(0).toUpperCase() + id.slice(1)
}
type DriverReactions = Pick<DriverProgressSnapshot, 'totalXp' | 'legacyReactionLevel' | 'giftedReactionIds'>
export interface ReactionEntitlement extends DriverReactions {
  readonly forgePass?: ForgeProgress | undefined
  readonly seasonPasses?: readonly SeasonPass[] | undefined
}

export function reactionEntitlement(progress?: { driverProgress?: DriverReactions; forgePass?: ForgeProgress; seasonPasses?: readonly SeasonPass[] } | null): ReactionEntitlement {
  return { totalXp: 0, ...progress?.driverProgress, forgePass: progress?.forgePass, seasonPasses: progress?.seasonPasses }
}

/** Resolve milestones from the actual reward schedule, without manufacturing XP or gifts. */
function ownsPassReaction(id: RaceReaction, pass: ForgeProgress | undefined, season: SeasonDefinition): boolean {
  if (pass?.seasonId !== season.id) return false
  for (let day = 0; day <= forgeLevel(pass); day++) {
    for (const lane of FORGE_LANES) {
      const reward = forgeReward(day, lane, season)
      if (reward?.kind === 'reaction' && reward.id === id) return true
    }
  }
  return false
}

export function ownsReaction(id: RaceReaction, progress?: ReactionEntitlement): boolean {
  if (!isCareerReaction(id)) return DEFAULT_REACTION_LOADOUT.some(free => free === id) || ownsPassReaction(id, progress?.forgePass, winterSeason) ||
    Boolean(progress?.seasonPasses?.some(pass => ownsPassReaction(id, pass.progress, pass.season)))
  return Boolean(progress?.giftedReactionIds?.includes(id)) || Math.max(driverLevel(progress?.totalXp ?? 0).level, progress?.legacyReactionLevel ?? 0) >= CAREER_REACTIONS[id].level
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

/** Local preference is never an entitlement. Every read is filtered by the current account's entitlements. */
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
