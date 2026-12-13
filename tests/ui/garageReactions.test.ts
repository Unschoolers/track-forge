// @vitest-environment jsdom
import { requireFixture } from '../fixtures/requireFixture'
import { expect, it, vi } from 'vitest'
import { DEFAULT_REACTION_LOADOUT } from '@/domain/progression/reactionLoadout'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { createGarageReactionPanel } from '@/ui/components/garageReactionPanel'
import { createRaceReaction } from '@/ui/components/raceReaction'

it('lets players choose a slot and replace it with an unlocked reaction, not a locked one', () => {
  let equipped: readonly RaceReaction[] = DEFAULT_REACTION_LOADOUT
  const save = vi.fn((ids: readonly RaceReaction[]) => { equipped = ids; return true })
  const panel = createGarageReactionPanel({ read: () => ({ totalXp: 6000, equipped, canEdit: true }), save })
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

it('previews only the tapped reaction and restarts playback on repeated taps', () => {
  let equipped: readonly RaceReaction[] = DEFAULT_REACTION_LOADOUT
  const save = vi.fn((ids: readonly RaceReaction[]) => { equipped = ids; return true })
  const panel = createGarageReactionPanel({ read: () => ({ totalXp: 6000, equipped, canEdit: true }), save })
  const control = (id: string) => requireFixture(panel.root.querySelector<HTMLButtonElement>('[data-action="' + id + '"]'))
  const playing = () => [...panel.root.querySelectorAll('.garage-reaction-preview')]
  expect(playing()).toHaveLength(0)
  control('reaction-slot-3').click()
  expect(playing()).toEqual([control('reaction-slot-3').querySelector('.race-reaction')])
  expect(save).not.toHaveBeenCalled()
  const first = playing()[0]
  control('reaction-slot-3').click()
  expect(playing()).toHaveLength(1)
  expect(playing()[0]).not.toBe(first)
  control('equip-reaction-seriously').click()
  expect(playing()).toEqual([control('equip-reaction-seriously').querySelector('.race-reaction')])
  expect(equipped[3]).toBe('seriously')
  expect(save).toHaveBeenCalledOnce()
  control('equip-reaction-trash-talk').click()
  expect(playing()).toEqual([control('equip-reaction-seriously').querySelector('.race-reaction')])
  expect(save).toHaveBeenCalledOnce()
})

it('lets a downgraded player equip a grandfathered reaction without unlocking later ones', () => {
  let equipped: readonly RaceReaction[] = DEFAULT_REACTION_LOADOUT
  const save = vi.fn((ids: readonly RaceReaction[]) => { equipped = ids; return true })
  const panel = createGarageReactionPanel({ read: () => ({ totalXp: 8020, legacyReactionLevel: 10, equipped, canEdit: true }), save })
  const control = (id: string) => requireFixture(panel.root.querySelector<HTMLButtonElement>('[data-action="equip-reaction-' + id + '"]'))
  expect(control('brake-failure').disabled).toBe(false)
  expect(control('overheated').disabled).toBe(true)
  control('brake-failure').click()
  expect(equipped[0]).toBe('brake-failure')
})
