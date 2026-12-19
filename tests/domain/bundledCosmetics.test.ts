import { describe, expect, it } from 'vitest'
import { bundledReactionId, bundledStudioCosmetics, bundledTopperIcon } from '../../src/domain/contentStudio/bundledCosmetics.js'
import { decodeStudioContent } from '../../src/domain/contentStudio/catalog.js'
import { RACE_REACTIONS } from '../../src/domain/progression/trackChallenge.js'
import { CAREER_REACTIONS, isCareerReactionId } from '../../src/domain/progression/careerReactions.js'
import { TOPPER_ICONS } from '../../src/application/multiplayer/playerIdentity.js'

describe('bundled studio cosmetics', () => {
  it('covers every shipped reaction and topper with their runtime metadata', () => {
    const all = bundledStudioCosmetics()
    const reactions = all.filter(item => item.kind === 'reaction')
    const toppers = all.filter(item => item.kind === 'topper')
    expect(reactions).toHaveLength(18)
    expect(toppers).toHaveLength(11)
    expect(new Set(all.map(item => item.id)).size).toBe(29)
    expect(reactions.map(item => bundledReactionId(item.id))).toEqual(Object.keys(RACE_REACTIONS))
    expect(toppers.map(item => bundledTopperIcon(item.id))).toEqual(Object.keys(TOPPER_ICONS))
    for (const item of all) {
      expect(decodeStudioContent(item)).toEqual(item)
      expect(item).toMatchObject({ car: 'blue', rarity: 'Common', artwork: { type: 'bundled' } })
      expect(() => decodeStudioContent({ ...item, kind: item.kind === 'reaction' ? 'topper' : 'reaction' })).toThrow()
      expect(() => decodeStudioContent({ ...item, car: 'red' })).toThrow()
    }
    for (const item of reactions) {
      const id = bundledReactionId(item.id)
      if (!id) throw new Error('Missing bundled reaction ID')
      const seasonal = id === 'happy-santa' || id === 'cheeky-snowman'
      const columns = isCareerReactionId(id) ? CAREER_REACTIONS[id].columns : seasonal ? 3 : 9
      expect(item).toMatchObject({ columns, frames: isCareerReactionId(id) ? columns ** 2 : 9, fps: 10 })
    }
    expect(bundledReactionId('reaction:smile')).toBeUndefined()
    expect(bundledTopperIcon('game:reaction:smile')).toBeUndefined()
    expect(() => decodeStudioContent({ ...reactions[0], id: 'reaction:smile' })).toThrow()
  })
})
