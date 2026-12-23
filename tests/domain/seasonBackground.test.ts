import { expect, it } from 'vitest'
import {
  decodeSeasonBackgroundAwards, decodeSeasonBackgroundDefinition, decodeSeasonBackgroundDefinitions,
  backgroundDefinitionForReward, seasonBackgroundDefinition, seasonBackgroundFeature,
} from '@/domain/progression/seasonBackground'
import { decodeSeasonDefinition, newSeason, validateSeason, winterSeason } from '@/domain/progression/seasonDefinition'
import { seasonalFeatureRegistry } from '@/domain/progression/seasonalFeatureRegistry'

const art = { id: 'winter-night', revision: 'a'.repeat(64) }
const reward = backgroundDefinitionForReward(winterSeason.id, { kind: 'background', title: 'Winter night', artwork: art })
const award = { ...reward, acquiredAt: winterSeason.startsAt }

it('separates exact track reward revisions from the automatic home scene, never using a promotion', () => {
  expect(reward.artwork).toEqual(art)
  expect(seasonBackgroundDefinition(winterSeason)).toEqual({ id: 'theme:hearth', seasonId: winterSeason.id, title: winterSeason.title, artwork: 'hearth' })
  expect(seasonBackgroundDefinition({ ...winterSeason, theme: 'red' }).artwork).toBe('circuit')
  expect(decodeSeasonBackgroundDefinition(reward)).toEqual(reward)
  expect(seasonBackgroundFeature(reward)).toMatchObject({ id: `${winterSeason.id}:${reward.id}`, gifting: 'not-giftable', preview: { mode: 'background' } })
  expect(seasonalFeatureRegistry([], [], [reward]).find(feature => feature.kind === 'season-background')).toEqual(seasonBackgroundFeature(reward))
})

it('preserves acquisition time and rejects duplicate background identities and untrusted artwork', () => {
  expect(decodeSeasonBackgroundAwards([award])).toEqual([award])
  expect(decodeSeasonBackgroundAwards([award, award])).toBeUndefined()
  const another = backgroundDefinitionForReward(winterSeason.id, { kind: 'background', title: reward.title, artwork: { ...art, revision: 'b'.repeat(64) } })
  expect(decodeSeasonBackgroundAwards([award, { ...another, acquiredAt: award.acquiredAt }])).toHaveLength(2)
  expect(decodeSeasonBackgroundDefinitions([reward, reward])).toBeUndefined()
  for (const artwork of ['https://example.com/a.png', { id: 'ok', revision: 'bad' }, { ...art, url: 'https://example.com' }])
    expect(decodeSeasonBackgroundAwards([{ ...award, artwork }])).toBeUndefined()
  expect(decodeSeasonBackgroundAwards([{ ...award, acquiredAt: -1 }])).toBeUndefined()
  expect(decodeSeasonBackgroundAwards([{ ...award, seasonId: 'bad' }])).toBeUndefined()
  expect(decodeSeasonBackgroundAwards([{ ...award, title: '' }])).toBeUndefined()
})

it('registers pinned track backgrounds and distinguishes revisions rather than display names', () => {
  const draft = newSeason('af5be958-ab00-4ab2-8ee7-92594614acae')
  const first = { kind: 'background' as const, title: 'Night harbor', artwork: art }
  const second = { ...first, artwork: { ...art, revision: 'b'.repeat(64) } }
  const season = { ...draft, free: [first, second, ...draft.free.slice(2)] }
  expect(decodeSeasonDefinition(season)).toEqual(season)
  expect(seasonalFeatureRegistry([], [season]).filter(feature => feature.kind === 'season-background')).toHaveLength(2)
  expect(validateSeason(season)).not.toContain('A collectible can only appear once in a season.')
  const duplicate = { ...first, title: 'Renamed harbor' }
  expect(validateSeason({ ...season, free: [first, duplicate, ...season.free.slice(2)] })).toContain('A collectible can only appear once in a season.')
})
