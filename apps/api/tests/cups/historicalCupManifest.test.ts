import { expect, it } from 'vitest'
import { WEEKLY_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { historicalCupManifest } from '../../src/cups/historicalCupManifest.js'

it('freezes the exact previous Cup car, course order and extra reward', () => {
  const row = historicalCupManifest(WEEKLY_CUP_START + 7)
  expect(row.snapshot).toEqual(weeklyCup(WEEKLY_CUP_START + 7))
  expect(row.snapshot).toMatchObject({ car: 'yellow', extraReward: { skinId: 'yellow:vintage', topRank: 3 } })
  expect(row.admission).toBe('closed')
  expect(row.ttl).toBe(-1)
  expect(row.revision).toMatch(/^[a-f0-9]{64}$/)
  expect(row.revision).not.toBe(historicalCupManifest(WEEKLY_CUP_START).revision)
})
