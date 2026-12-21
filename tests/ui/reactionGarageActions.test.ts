import { expect, it } from 'vitest'
import { DEFAULT_REACTION_LOADOUT, type ReactionLoadoutPreference } from '@/domain/progression/reactionLoadout'
import { newSeason } from '@/domain/progression/seasonDefinition'
import { reactionGarageActions } from '@/ui/components/reactionGarageActions'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { UiControllerPort } from '@/ui/uiHostPorts'

function actionsFor(progress: unknown) {
  const preferences: { reactionLoadout?: ReactionLoadoutPreference } = {}
  const controller = {
    snapshot: () => ({ preferences }),
    dispatch: (action: { preferences: typeof preferences }) => Object.assign(preferences, action.preferences),
  } as unknown as UiControllerPort
  const cloud = { snapshot: () => ({ userId: 'owner', progress }) } as unknown as CloudProgressPort
  return reactionGarageActions(controller, cloud)
}

it('lets a player with only a new season pass equip its earned reaction', () => {
  const season = { ...newSeason('12345678-1234-4234-8234-123456789abc'), welcome: { kind: 'reaction', id: 'cheeky-snowman' } as const }
  const actions = actionsFor({ seasonPasses: [{ season, progress: { seasonId: season.id, days: [], spins: [] } }] })
  expect(actions.read().canEdit).toBe(true)
  const ids = ['cheeky-snowman', ...DEFAULT_REACTION_LOADOUT.slice(1)] as const
  expect(actions.save(ids)).toBe(true)
  expect(actions.read().equipped).toEqual(ids)
  expect(actions.save(['happy-santa', ...DEFAULT_REACTION_LOADOUT.slice(1)])).toBe(false)
})

it('keeps editing disabled without progression evidence', () => {
  const actions = actionsFor({ seasonPasses: [] })
  expect(actions.read().canEdit).toBe(false)
  expect(actions.save(DEFAULT_REACTION_LOADOUT)).toBe(false)
})
