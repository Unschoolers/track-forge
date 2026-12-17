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
