import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DEFAULT_REACTION_LOADOUT } from '@/domain/progression/reactionLoadout'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { createGarageReactionPanel } from '@/ui/components/garageReactionPanel'
import { createRaceReaction } from '@/ui/components/raceReaction'

it('lets players choose a slot and replace it with an unlocked reaction, not a locked one', () => {
  let equipped: readonly RaceReaction[] = DEFAULT_REACTION_LOADOUT
  const save = vi.fn((ids: readonly RaceReaction[]) => { equipped = ids; return true })
  const panel = createGarageReactionPanel({ read: () => ({ totalXp: 3000, equipped, canEdit: true }), save })
  const control = (id: string) => requireFixture(panel.root.querySelector<HTMLButtonElement>('[data-action="' + id + '"]'))
  expect(panel.root.querySelectorAll('.garage-reaction-slot')).toHaveLength(8)
  expect(control('equip-reaction-trash-talk').disabled).toBe(true)
  control('reaction-slot-3').click()
  control('equip-reaction-seriously').click()
  expect(save).toHaveBeenCalledOnce()
  expect(equipped[3]).toBe('seriously')
  expect(control('reaction-slot-3').getAttribute('aria-label')).toContain('Seriously?')
})
it('uses the same rendering class for legacy, 9-frame and 16-frame reaction art', () => {
  const icons = ['smile', 'seriously', 'trash-talk'].map(id => createRaceReaction(id as RaceReaction))
  expect(icons.every(icon => icon.classList.contains('race-reaction'))).toBe(true)
  expect(icons.map(icon => icon.dataset.reactionGrid)).toEqual([undefined, '3', '4'])
})
