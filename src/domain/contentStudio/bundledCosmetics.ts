import { RACE_REACTIONS, isRaceReaction, REACTION_GRIDS, isGridReaction, type RaceReaction } from '../progression/raceReactions.js'
import { TOPPER_ICONS, type TopperIcon } from '../playerTopper.js'

const topperId = (icon: TopperIcon): string => `game:topper:${icon.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`
export function bundledReactionId(id: string): RaceReaction | undefined {
  const value = id.startsWith('game:reaction:') ? id.slice('game:reaction:'.length) : ''
  return isRaceReaction(value) ? value : undefined
}
export function bundledTopperIcon(id: string): TopperIcon | undefined {
  return (Object.keys(TOPPER_ICONS) as TopperIcon[]).find(icon => topperId(icon) === id)
}
export function bundledStudioCosmetics() {
  const reactions = (Object.keys(RACE_REACTIONS) as RaceReaction[]).map(id => {
    const grid = isGridReaction(id) ? REACTION_GRIDS[id] : undefined
    const columns = grid?.columns ?? 9
    return { id: `game:reaction:${id}`, kind: 'reaction', label: grid?.label ?? id.charAt(0).toUpperCase() + id.slice(1), rarity: 'Common', car: 'blue', artwork: { type: 'bundled' }, frames: grid ? columns * columns : 9, columns, fps: 10 } as const
  })
  const toppers = (Object.keys(TOPPER_ICONS) as TopperIcon[]).map(icon => ({ id: topperId(icon), kind: 'topper', label: TOPPER_ICONS[icon], rarity: 'Common', car: 'blue', artwork: { type: 'bundled' } } as const))
  return [...reactions, ...toppers]
}
