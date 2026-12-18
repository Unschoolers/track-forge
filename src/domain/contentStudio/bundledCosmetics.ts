import { RACE_REACTIONS, isRaceReaction, type RaceReaction } from '../progression/trackChallenge.js'
import { CAREER_REACTIONS, isCareerReactionId } from '../progression/careerReactions.js'
import { TOPPER_ICONS, type TopperIcon } from '../playerTopper.js'
import type { StudioContent } from './catalog.js'

const topperId = (icon: TopperIcon): string => `game:topper:${icon.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`
export function bundledReactionId(id: string): RaceReaction | undefined {
  const value = id.startsWith('game:reaction:') ? id.slice('game:reaction:'.length) : ''
  return isRaceReaction(value) ? value : undefined
}
export function bundledTopperIcon(id: string): TopperIcon | undefined {
  return (Object.keys(TOPPER_ICONS) as TopperIcon[]).find(icon => topperId(icon) === id)
}
export function bundledStudioCosmetics(): readonly StudioContent[] {
  const reactions: StudioContent[] = (Object.keys(RACE_REACTIONS) as RaceReaction[]).map(id => {
    const career = isCareerReactionId(id) ? CAREER_REACTIONS[id] : undefined
    const columns = career?.columns ?? 9
    return { id: `game:reaction:${id}`, kind: 'reaction', label: career?.label ?? id.charAt(0).toUpperCase() + id.slice(1), rarity: 'Common', car: 'blue', artwork: { type: 'bundled' }, frames: career ? columns * columns : 9, columns, fps: 10 }
  })
  const toppers: StudioContent[] = (Object.keys(TOPPER_ICONS) as TopperIcon[]).map(icon => ({ id: topperId(icon), kind: 'topper', label: TOPPER_ICONS[icon], rarity: 'Common', car: 'blue', artwork: { type: 'bundled' } }))
  return [...reactions, ...toppers]
}
