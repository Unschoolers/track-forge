import { expect, it } from 'vitest'
import { createProgress, refreshProgress, publicProgress } from '../../src/progression/progress.js'
import { advanceSeasonal, decodeSeasonalCatalog, seasonalStatus } from '../../src/progression/seasonal.js'
import { activityReceipt } from '../../src/progression/verifiedActivity.js'
const now = Date.UTC(2026, 11, 1)
const event = { id: 'winter-v1', title: 'Winter', startsAt: now, endsAt: now + 86400000, activity: 'win', target: 2, outfitId: 'red:winter' }
const catalog = decodeSeasonalCatalog([event])
const win = { kind: 'race', activities: ['finish', 'win'] } as const
it('validates the server catalog and rejects default avatars, bad targets and duplicate IDs', () => {
  for (const invalid of [{ ...event, target: 0 }, { ...event, outfitId: 'red:default' }, { ...event, endsAt: now }]) {
    expect(() => decodeSeasonalCatalog([invalid])).toThrow()
  }
  expect(() => decodeSeasonalCatalog([event, event])).toThrow()
})
it('uses exclusive UTC end times and preserves ownership after expiration', () => {
  const player = createProgress('111', now)
  expect(advanceSeasonal(player, catalog, now - 1, win)).toBe(player)
  expect(advanceSeasonal(player, catalog, now + 86400000, win)).toBe(player)
  const one = advanceSeasonal(player, catalog, now, win)
  expect(seasonalStatus(one, catalog, now)[0]).toMatchObject({ count: 1, completed: false })
  const done = advanceSeasonal(one, catalog, now + 1, win)
  expect(done.ownedOutfits).toEqual(['red:winter'])
  expect(advanceSeasonal(done, catalog, now + 2, win)).toBe(done)
  expect(seasonalStatus(done, catalog, now + 86400000)).toEqual([])
  expect(refreshProgress(done, now + 86400000 * 14).ownedOutfits).toEqual(['red:winter'])
  expect(() => advanceSeasonal(one, decodeSeasonalCatalog([{ ...event, target: 1 }]), now, win)).toThrow('definition changed')
})
it('requires a real verified finish and canonicalizes receipt facts', () => {
  expect(() => activityReceipt('111', { id: 'race-1', occurredAt: now, event: { kind: 'race', activities: ['win'] } }, now)).toThrow('race activities')
  const first = activityReceipt('111', { id: 'race-1', occurredAt: now, event: win }, now)
  const second = activityReceipt('111', { id: 'race-1', occurredAt: now, event: { kind: 'race', activities: ['win', 'finish'] } }, now)
  expect(first).toEqual(second)
})

it('stores actual avatar rarity only when a verified seasonal reward completes', () => {
  const rare = decodeSeasonalCatalog([{ ...event, rarity: 'Super Rare' }])
  const player = createProgress('111', now)
  const one = advanceSeasonal(player, rare, now, win)
  expect(publicProgress(one).avatarRewards).toBeUndefined()
  const done = advanceSeasonal(one, rare, now + 1, win)
  expect(publicProgress(done).avatarRewards).toEqual([{ outfitId: event.outfitId, label: event.title, rarity: 'Super Rare' }])
  expect(publicProgress(done).ownedOutfits).toEqual([event.outfitId])
  expect(publicProgress(player).avatarRewards).toBeUndefined()
  expect(() => decodeSeasonalCatalog([{ ...event, rarity: 'invented' }])).toThrow()
})
