import { expect, it } from 'vitest'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/weeklyEvents.js'
import { backgroundDefinitionForReward, seasonBackgroundDefinition } from '../../../../src/domain/progression/seasonBackground.js'
import { winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { advanceForgePassFromCup, createProgress, publicProgress } from '../../src/progression/progress.js'
import { progressionRewardGrants } from '../../src/progression/progressionRewardGrants.js'
import { awardSeasonBackground, equipSeasonBackground } from '../../src/progression/seasonBackgroundOwnership.js'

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
