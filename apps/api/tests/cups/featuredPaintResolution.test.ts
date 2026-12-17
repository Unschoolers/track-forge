import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { featuredPaintCar, CAR_PALETTE, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { claimQuestReward, newQuestLedger, QUEST_RULES, periodIds, rewardCans } from '../../../../src/domain/progression/quests.js'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { resolveCupConfiguration } from '../../src/cups/weeklyCupResolution.js'
import { resolveFeaturedPaintCar } from '../../src/cups/featuredPaintResolution.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../src/domain/race/cupEarlyAdvance.js'

vi.mock('../../src/cups/cupPartitionCalendar.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/cupPartitionCalendar.js')>(),
  partitionedNaturalWeekAt: vi.fn(async () => undefined),
}))
vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
vi.mock('../../src/cups/weeklyCupResolution.js', () => ({ resolveCupConfiguration: vi.fn() }))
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

it('changes featured paint at the exact cutoff without changing quest period identity', async () => {
  const previous = { schemaVersion: 1 as const, source: 'bundled' as const, revision: 'a'.repeat(64), snapshot: weeklyCup(week) }
  const next = { schemaVersion: 1 as const, source: 'published' as const, revision: 'b'.repeat(64),
    snapshot: { ...weeklyCup(week + 7), car: 'green' as const } }
  const plan = requireFixture(planEarlyCupAdvance(previous, next, now))
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, id) => id === week ?
    { state: { ...newCupLifecycle(week), committed: { token: 'a'.repeat(32), plan } }, etag: '1' } : undefined)
  vi.mocked(resolveCupConfiguration).mockImplementation(async (_config, id) => id === week ? previous : next)
  expect(await resolveFeaturedPaintCar(config, now - 1)).toBe(previous.snapshot.car)
  expect(await resolveFeaturedPaintCar(config, now)).toBe('green')
  expect(periodIds(now).weekly).toBe(periodIds(now - 1).weekly)
})

it('keeps weekly paint rotation independent of the unavailable partitioned Cup', async () => {
  const first = FIRST_PARTITIONED_CUP_WEEK
  await expect(resolveFeaturedPaintCar(config, first * 86400000)).resolves.toBe(featuredPaintCar(first))
  expect(resolveCupConfiguration).not.toHaveBeenCalled()
})
