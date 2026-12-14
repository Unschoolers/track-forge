import { beforeEach, expect, it, vi } from 'vitest'
import { featuredPaintCar, CAR_PALETTE, paintTotal } from '../../../src/domain/progression/carPaint.js'
import { claimQuestReward, newQuestLedger, QUEST_RULES, periodIds, rewardCans } from '../../../src/domain/progression/quests.js'
import { weeklyCup, WEEKLY_CUP_START } from '../../../src/domain/race/cupLeaderboard.js'
import type { ApiConfig } from './config.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'
import { resolveFeaturedPaintCar } from './featuredPaintResolution.js'

vi.mock('./weeklyCupResolution.js', () => ({ resolveCupConfiguration: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const now = week * 86400000 + 1000
const snapshot = { ...weeklyCup(week), car: 'green' as const, reward: 'green:world-cup-racer', podiumReward: 'green:podium-racer' }
beforeEach(() => { vi.resetAllMocks() })

it('targets the remotely selected featured car for all weekly quest drops without changing the amount', async () => {
  vi.mocked(resolveCupConfiguration).mockResolvedValue({ schemaVersion: 1, source: 'published', revision: 'a'.repeat(64), snapshot })
  const featured = await resolveFeaturedPaintCar(config, now)
  expect(featured).toBe('green')
  expect(resolveCupConfiguration).toHaveBeenCalledWith(config, week)
  const ledger = newQuestLedger(now)
  const earned = { ...ledger, weekly: { ...ledger.weekly, counts: { ...ledger.weekly.counts, win: QUEST_RULES.win.weekly.target } } }
  const claimed = claimQuestReward(earned, now, { period: 'weekly', periodId: week, reward: 'win' }, () => 0.98, featured)
  const color = CAR_PALETTE.green[3]
  if (!color) throw new Error('Missing Super Rare paint.')
  expect(claimed.inventory[color]).toBe(rewardCans('weekly', 'win'))
  expect(paintTotal(claimed.inventory)).toBe(rewardCans('weekly', 'win'))
})

it('preserves the legacy rotation before Cups existed and propagates authoritative lookup errors', async () => {
  const earlier = (WEEKLY_CUP_START - 7) * 86400000
  expect(await resolveFeaturedPaintCar(config, earlier)).toBe(featuredPaintCar(periodIds(earlier).weekly))
  expect(resolveCupConfiguration).not.toHaveBeenCalled()
  vi.mocked(resolveCupConfiguration).mockRejectedValueOnce(new Error('Manifest unavailable'))
  await expect(resolveFeaturedPaintCar(config, now)).rejects.toThrow('Manifest unavailable')
})
