// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createBundledReactionVisual } from '@/ui/admin/contentStudio/studioBundledReaction'

describe('bundled reaction visuals', () => {
  it('uses the game reaction renderer and freezes thumbnail animation', () => {
    const visual = createBundledReactionVisual('game:reaction:cry', true)
    expect(visual?.classList.contains('race-reaction')).toBe(true)
    expect(visual?.style.animation).toBe('none')
    expect(visual?.style.getPropertyValue('--reaction-y')).toBe(`${100 / 7}%`)
  })

  it('leaves the career reaction animated and rejects unknown IDs', () => {
    const visual = createBundledReactionVisual('game:reaction:seriously')
    expect(visual?.dataset.reactionGrid).toBe('3')
    expect(visual?.style.animation).toBe('')
    expect(createBundledReactionVisual('game:reaction:missing')).toBeUndefined()
  })
})
