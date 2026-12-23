import { expect, it } from 'vitest'
import { seasonBackgroundDefinition } from '../../../../src/domain/progression/seasonBackground.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { createProgress, publicProgress } from '../../src/progression/progress.js'
import { progressionRewardGrants } from '../../src/progression/progressionRewardGrants.js'
import { awardSeasonBackground, equipSeasonBackground } from '../../src/progression/seasonBackgroundProgress.js'

const now = winterSeason.startsAt
const definition = seasonBackgroundDefinition(winterSeason)
const initial = createProgress('player', now)

it('grants the pinned welcome artwork once without modifying pass progress or wallet', () => {
  const awarded = awardSeasonBackground(initial, definition, now)
  expect(awarded.backgroundAwards).toEqual([{ ...definition, acquiredAt: now }])
  expect(awarded.ledger).toBe(initial.ledger)
  expect(awarded.forgePass).toBe(initial.forgePass)
  expect(awarded.seasonPasses).toBe(initial.seasonPasses)
  expect(awardSeasonBackground(awarded, { ...definition, artwork: 'red' }, now + 1)).toBe(awarded)
  const grants = progressionRewardGrants(initial, awarded, now)
  expect(grants).toMatchObject([{ userId: 'player', sourceType: 'season-pass',
    sourceId: `season-background:${definition.seasonId}`, seasonId: definition.seasonId,
    grantedAt: now, items: [{ kind: 'background', rewardId: definition.seasonId, quantity: 1 }] }])
  expect(progressionRewardGrants(awarded, awarded, now + 1)).toEqual([])
  expect(progressionRewardGrants(initial, awarded, now + 1)[0]?.id).toBe(grants[0]?.id)
})

it('selects and clears only owned backgrounds without issuing another reward', () => {
  expect(() => equipSeasonBackground(initial, { seasonId: definition.seasonId })).toThrow('not owned')
  const awarded = awardSeasonBackground(initial, definition, now)
  expect(() => equipSeasonBackground(awarded, { seasonId: 'another-season' })).toThrow('not owned')
  expect(() => equipSeasonBackground(awarded, {})).toThrow()
  const selected = equipSeasonBackground(awarded, { seasonId: definition.seasonId })
  expect(publicProgress(selected)).toMatchObject({ backgroundAwards: [{ ...definition, acquiredAt: now }],
    selectedBackgroundSeasonId: definition.seasonId })
  expect(equipSeasonBackground(selected, { seasonId: definition.seasonId })).toBe(selected)
  expect(progressionRewardGrants(awarded, selected, now)).toEqual([])
  const cleared = equipSeasonBackground(selected, { seasonId: null })
  expect(publicProgress(cleared).selectedBackgroundSeasonId).toBeNull()
  expect(cleared.backgroundAwards).toBe(awarded.backgroundAwards)
})
