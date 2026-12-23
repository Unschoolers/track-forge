import { expect, it } from 'vitest'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/weeklyEvents.js'
import { backgroundDefinitionForReward, seasonBackgroundDefinition } from '../../../../src/domain/progression/seasonBackground.js'
import { winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { advanceForgePassFromCup, createProgress, publicProgress } from '../../src/progression/progress.js'
import { progressionRewardGrants } from '../../src/progression/progressionRewardGrants.js'
import { awardSeasonBackground, correctWinterWelcome, equipSeasonBackground } from '../../src/progression/seasonBackgroundOwnership.js'

const now = winterSeason.endsAt
const seasonId = '12345678-1234-4234-8234-123456789abc'
const red = { kind: 'background', title: 'Red background', artwork: 'red' } as const
const blue = { kind: 'background', title: 'Blue background', artwork: 'blue' } as const
const season: SeasonDefinition = { ...winterSeason, id: seasonId, title: 'Next season',
  startsAt: now, endsAt: now + 30 * 86_400_000, weeks: [WEEKLY_CUP_START, WEEKLY_CUP_START + 7],
  free: winterSeason.free.map((reward, index) => index === 0 ? red : index === 1 ? blue : reward) }
const initial = createProgress('player', now)

it('awards multiple backgrounds from the same season only after their levels are earned', () => {
  const first = advanceForgePassFromCup(initial, WEEKLY_CUP_START, now, season)
  expect(first.backgroundAwards).toEqual([{ ...backgroundDefinitionForReward(seasonId, red), acquiredAt: now }])
  const second = advanceForgePassFromCup(first, WEEKLY_CUP_START + 7, now + 1, season)
  expect(second.backgroundAwards).toEqual([
    { ...backgroundDefinitionForReward(seasonId, red), acquiredAt: now },
    { ...backgroundDefinitionForReward(seasonId, blue), acquiredAt: now + 1 },
  ])
  expect(advanceForgePassFromCup(second, WEEKLY_CUP_START + 7, now + 2, season)).toBe(second)
  expect(progressionRewardGrants(first, second, now + 1).filter(grant => grant.items.some(item => item.kind === 'background'))).toMatchObject([{
    sourceType: 'season-pass', sourceId: 'season-background:theme:blue', seasonId,
    items: [{ kind: 'background', rewardId: 'theme:blue', quantity: 1 }],
  }])
})

it('deduplicates the same artwork across welcome and track rewards and preserves its original provenance', () => {
  const welcome = seasonBackgroundDefinition(winterSeason)
  const owned = awardSeasonBackground(initial, welcome, now)
  const same = { ...welcome, seasonId, title: 'Another title' }
  expect(awardSeasonBackground(owned, same, now + 1)).toBe(owned)
  expect(progressionRewardGrants(owned, owned, now + 1)).toEqual([])
  const retry = awardSeasonBackground(initial, welcome, now + 1)
  expect(progressionRewardGrants(initial, retry, now + 1)[0]?.id)
    .toBe(progressionRewardGrants(initial, owned, now)[0]?.id)
})

it('only equips owned backgrounds and explicitly clears selection', () => {
  expect(() => equipSeasonBackground(initial, { backgroundId: 'theme:red' })).toThrow('not owned')
  const owned = awardSeasonBackground(initial, backgroundDefinitionForReward(seasonId, red), now)
  expect(() => equipSeasonBackground(owned, {})).toThrow()
  expect(() => equipSeasonBackground(owned, { backgroundId: 'theme:blue' })).toThrow('not owned')
  const selected = equipSeasonBackground(owned, { backgroundId: 'theme:red' })
  expect(publicProgress(selected, undefined, true).selectedBackgroundId).toBe('theme:red')
  expect(equipSeasonBackground(selected, { backgroundId: 'theme:red' })).toBe(selected)
  const cleared = equipSeasonBackground(selected, { backgroundId: null })
  expect(publicProgress(cleared, undefined, true).selectedBackgroundId).toBeNull()
  expect(cleared.backgroundAwards).toBe(owned.backgroundAwards)
})

it('omits incompatible season definitions and ownership from legacy responses', () => {
  const progress = advanceForgePassFromCup(initial, WEEKLY_CUP_START, now, season)
  expect(publicProgress(progress).seasonPasses).toBeUndefined()
  expect(publicProgress(progress)).not.toHaveProperty('backgroundAwards')
  expect(publicProgress(progress, undefined, true).seasonPasses?.[0]?.season).toEqual(season)
  expect(publicProgress(progress, undefined, true).backgroundAwards).toHaveLength(1)
  expect(publicProgress({ ...initial, seasonPasses: [{ season: { ...season, free: winterSeason.free },
    progress: { seasonId, days: [], spins: [] } }] }).seasonPasses).toHaveLength(1)
})

const wrongPoster = { id: 'winter-promo', revision: 'a'.repeat(64) }

it.each(['winter', wrongPoster] as const)('corrects a previously owned Winter welcome without changing its acquisition date or issuing a duplicate reward ($artwork)', artwork => {
  const old = backgroundDefinitionForReward(winterSeason.id, { kind: 'background', title: winterSeason.title, artwork })
  const owned = { ...initial, backgroundAwards: [{ ...old, acquiredAt: now - 1 }], selectedBackgroundId: old.id }
  const corrected = correctWinterWelcome(owned)
  const intended = seasonBackgroundDefinition(winterSeason)
  expect(corrected.backgroundAwards).toEqual([{ ...intended, acquiredAt: now - 1 }])
  expect(corrected.selectedBackgroundId).toBe(intended.id)
  expect(progressionRewardGrants(owned, corrected, now)).toEqual([])
  expect(correctWinterWelcome(corrected)).toBe(corrected)
  expect(awardSeasonBackground(corrected, intended, now)).toBe(corrected)
})

it('deduplicates an already owned hearth, preserves first acquisition and leaves unrelated selections alone', () => {
  const old = backgroundDefinitionForReward(winterSeason.id, { kind: 'background', title: winterSeason.title, artwork: 'winter' })
  const hearth = backgroundDefinitionForReward(seasonId, { kind: 'background', title: 'Cozy home', artwork: 'hearth' })
  const unrelated = backgroundDefinitionForReward(seasonId, red)
  const owned = { ...initial, backgroundAwards: [
    { ...old, acquiredAt: now - 2 }, { ...hearth, acquiredAt: now - 1 }, { ...unrelated, acquiredAt: now },
  ], selectedBackgroundId: unrelated.id }
  const corrected = correctWinterWelcome(owned)
  expect(corrected.backgroundAwards).toEqual([
    { ...unrelated, acquiredAt: now }, { ...seasonBackgroundDefinition(winterSeason), acquiredAt: now - 2 },
  ])
  expect(corrected.selectedBackgroundId).toBe(unrelated.id)
  expect(progressionRewardGrants(owned, corrected, now)).toEqual([])
})

it('allows a later genuine explicit reward of the retired poster without colliding with the historical Winter receipt', () => {
  const old = backgroundDefinitionForReward(winterSeason.id, { kind: 'background', title: winterSeason.title, artwork: wrongPoster })
  const owned = { ...initial, backgroundAwards: [{ ...old, acquiredAt: now - 1 }], selectedBackgroundId: old.id }
  const historical = progressionRewardGrants(initial, owned, now - 1)[0]
  const actual = backgroundDefinitionForReward(seasonId, { kind: 'background', title: 'Collector artwork', artwork: wrongPoster })
  const earned = awardSeasonBackground(owned, actual, now + 1)
  expect(earned.backgroundAwards).toEqual([
    { ...seasonBackgroundDefinition(winterSeason), acquiredAt: now - 1 }, { ...actual, acquiredAt: now + 1 },
  ])
  expect(earned.selectedBackgroundId).toBe('theme:hearth')
  const grants = progressionRewardGrants(owned, earned, now + 1)
  expect(grants).toHaveLength(1)
  expect(grants[0]?.id).not.toBe(historical?.id)
  expect(grants[0]?.items).toEqual([{ rewardId: actual.id, kind: 'background', quantity: 1 }])
})
