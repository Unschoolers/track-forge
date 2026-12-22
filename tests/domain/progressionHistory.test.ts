import { PODIUM_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { validHistoricalCupXp } from '@/domain/progression/weeklyCupXp'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { MAX_COLLECTIBLE_OUTFITS } from '@/domain/progression/outfits'
import { expect, it } from 'vitest'
import { decodeProgressionHistory, MAX_HISTORY_RACES } from '@/domain/progression/progressionHistory'
import { WEEKLY_CUP_XP_START } from '@/domain/progression/weeklyCupXp'

const race = { raceId: '00000000-0000-0000-0000-000000000001', xp: 120, newStars: 1 }
const cup = { week: WEEKLY_CUP_XP_START, xp: 750, settled: true }

it('decodes committed race receipts and Cup totals without inventing a legacy timestamp', () => {
  expect(decodeProgressionHistory({ races: [race], cups: [cup] })).toEqual({ races: [race], cups: [cup] })
  expect(decodeProgressionHistory({ races: [{ ...race, at: 500, car: 'red', mode: 'ghost' }], cups: [] }))
    .toEqual({ races: [{ ...race, at: 500, car: 'red', mode: 'ghost' }], cups: [] })
})

it('rejects duplicate receipt identities, invalid amounts, unsupported dates and malformed Cup totals', () => {
  expect(decodeProgressionHistory({ races: [race, race], cups: [] })).toBeUndefined()
  expect(decodeProgressionHistory({ races: [], cups: [cup, cup] })).toBeUndefined()
  expect(decodeProgressionHistory({ races: [{ ...race, xp: -1 }], cups: [] })).toBeUndefined()
  expect(decodeProgressionHistory({ races: [{ ...race, at: Number.MAX_SAFE_INTEGER }], cups: [] })).toBeUndefined()
  expect(decodeProgressionHistory({ races: [], cups: [{ ...cup, settled: false }] })).toBeUndefined()
  expect(decodeProgressionHistory({ races: Array.from({ length: MAX_HISTORY_RACES + 1 }, () => race), cups: [] })).toBeUndefined()
})

it('decodes immutable collectible metadata without reviving retired ownership', () => {
  const week = PODIUM_CUP_START
  const metadata = { outfits: [{ outfitId: 'blue:seasonal-foo', eventId: 'winter-quest' }],
    legacyCupGrants: [{ week, outfitId: weeklyCup(week).reward, at: 500 }], vintageCup: { week, title: 'Vintage Cup' } }
  expect(decodeProgressionHistory({ races: [], cups: [], ...metadata })).toEqual({ races: [], cups: [], ...metadata })
  expect(decodeProgressionHistory({ races: [], cups: [], outfits: [{ outfitId: weeklyCup(week).reward, eventId: 'winter-quest' }] })).toBeUndefined()
  expect(decodeProgressionHistory({ races: [], cups: [], legacyCupGrants: [metadata.legacyCupGrants[0], metadata.legacyCupGrants[0]] })).toBeUndefined()
})

it('decodes unique dated Winter card acquisitions while keeping legacy metadata absent', () => {
  const acquisition = { outfitId: winterCardOutfit('blue', 'Common'), at: 1_750_000_000_000 }
  expect(decodeProgressionHistory({ races: [], cups: [], seasonCardDates: [acquisition] }))
    .toEqual({ races: [], cups: [], seasonCardDates: [acquisition] })
  expect(decodeProgressionHistory({ races: [], cups: [] })).toEqual({ races: [], cups: [] })
  expect(decodeProgressionHistory({ races: [], cups: [], seasonCardDates: [acquisition, acquisition] })).toBeUndefined()
})

it('rejects non-card outfits, invalid dates and oversized season card history', () => {
  const acquisition = { outfitId: winterCardOutfit('blue', 'Common'), at: 1_750_000_000_000 }
  for (const at of [Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE]) {
    expect(decodeProgressionHistory({ races: [], cups: [], seasonCardDates: [{ ...acquisition, at }] })).toBeUndefined()
  }
  expect(decodeProgressionHistory({ races: [], cups: [], seasonCardDates: [{ ...acquisition, outfitId: 'blue:podium-racer' }] }))
    .toBeUndefined()
  expect(decodeProgressionHistory({ races: [], cups: [], seasonCardDates: Array.from({ length: MAX_COLLECTIBLE_OUTFITS + 1 }, (_, index) => ({
    outfitId: winterCardOutfit('blue', 'Common'),
    at: index,
  })) })).toBeUndefined()
})

it('pins the v1 stored Cup XP receipt amounts independently of future policy changes', () => {
  expect(validHistoricalCupXp(WEEKLY_CUP_XP_START, 250, false)).toBe(true)
  for (const amount of [250, 500, 750, 1000]) expect(validHistoricalCupXp(WEEKLY_CUP_XP_START, amount, true)).toBe(true)
  expect(validHistoricalCupXp(WEEKLY_CUP_XP_START, 750, false)).toBe(false)
  expect(validHistoricalCupXp(WEEKLY_CUP_XP_START, 123, true)).toBe(false)
})
