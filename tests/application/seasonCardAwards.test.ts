import { expect, it } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import type { QuestSnapshot } from '@/application/progression/questService'
import { SeasonCardAwards } from '@/application/progression/seasonCardAwards'
import { FORGE_PASS } from '@/domain/progression/forgePass'
import { winterCardOutfit } from '@/domain/progression/winterCards'

it('keeps rehearsal milestones separate from live card reveals', () => {
  const awards = new SeasonCardAwards()
  const card = winterCardOutfit('blue', 'Common')
  const initial = { forgePass: { seasonId: FORGE_PASS.id, days: [], spins: [] }, ownedOutfits: [] } as unknown as QuestSnapshot
  const earned = { forgePass: { seasonId: FORGE_PASS.id, days: [1], spins: [] }, ownedOutfits: [card] } as unknown as QuestSnapshot
  const state = { quests: earned, overlay: { type: 'none' } } as unknown as AppSnapshot
  awards.observe('player', initial)
  awards.observe('player', initial, 'run-a')
  awards.observe('player', earned, 'run-a')
  expect(awards.present(state).overlay).toMatchObject({ type: 'season-reward', outfitId: card })
  awards.observe('player', initial)
  expect(awards.present(state).overlay.type).toBe('none')
  awards.observe('player', earned)
  expect(awards.present(state).overlay).toMatchObject({ type: 'season-reward', outfitId: card })
})
