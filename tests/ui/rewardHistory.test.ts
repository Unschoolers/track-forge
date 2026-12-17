// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { newQuestLedger } from '@/domain/progression/quests'
import { PODIUM_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'
import { awardOutfit } from '@/domain/progression/racerCards'
import { WEEKLY_CUP_XP_START } from '@/domain/progression/weeklyCupXp'
import type { PaintHistoryPage } from '@/domain/progression/paintTransaction'
import type { ProgressionHistory } from '@/domain/progression/progressionHistory'
import { createRewardHistory } from '@/ui/components/rewardHistory'
import { collectibleHistoryRows } from '@/ui/components/rewardHistoryRows'
import { requireFixture } from '../fixtures/requireFixture'

const raceId = '00000000-0000-0000-0000-000000000001'
const snapshot = { ledger: newQuestLedger(0), error: null }

it('shows a single card per earned Cup and does not duplicate its avatar entitlement', () => {
  const card = { week: PODIUM_CUP_START, car: weeklyCup(PODIUM_CUP_START).car, rank: 1, entrants: 100, revealed: true }
  const outfit = awardOutfit(card)
  const rows = collectibleHistoryRows({ ...snapshot, racerCards: [card],
    ownedOutfits: [outfit, `${card.car}:podium-racer`, 'blue:seasonal-foo'],
    avatarRewards: [{ outfitId: outfit, label: 'Cup avatar', rarity: 'Legendary' },
      { outfitId: 'blue:seasonal-foo', label: 'Seasonal racer', rarity: 'Rare' }], vintageSkin: 'owned' })
  expect(rows.map(row => row.id)).toEqual([`card:${card.week}`, 'outfit:blue:seasonal-foo', `skin:${VINTAGE_SKIN_ID}`])
  expect(rows[0]?.title).toContain('Legendary')
  expect(rows[0]?.detail).toContain('World #1')
  expect(rows[1]?.title).toContain('Rare avatar')
  expect(rows[1]?.detail).toContain('Acquisition date unavailable')
  expect(rows[2]?.detail).toContain('Acquisition date unavailable')
})

it('filters paint, collectibles and confirmed progression independently without fetching again', async () => {
  const paint = vi.fn(async (): Promise<PaintHistoryPage> => ({ items: [{
    id: 'paint:test:1', sequence: 1, kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1,
    type: 'inbox-gift', sourceId: 'test:1', timestamp: 500, delta: { silver: 1 },
  }] }))
  const progression = vi.fn(async (): Promise<ProgressionHistory> => ({
    races: [{ raceId, xp: 120, newStars: 1, mode: 'ghost', car: 'red', at: 500 }],
    cups: [{ week: WEEKLY_CUP_XP_START, xp: 750, settled: true }],
  }))
  const { root, dispose } = createRewardHistory({ paint, progression, snapshot }, vi.fn(), 'Back to racers')
  await vi.waitFor(() => expect(root.textContent).toContain('+120 XP · +1 star'))
  expect(root.textContent).toContain('Silver +1')
  expect(root.textContent).toContain('+750 XP')
  expect(root.textContent).toContain('Final total')
  const filter = (id: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="reward-history-filter-${id}"]`))
  filter('progression').click()
  expect(filter('progression').getAttribute('aria-pressed')).toBe('true')
  expect(root.querySelector('[data-transaction-id]')?.closest('[hidden]')).not.toBeNull()
  expect(root.querySelector('[data-reward-id^="race:"]')?.closest('[hidden]')).toBeNull()
  filter('all').click()
  expect(root.querySelector('[data-transaction-id]')?.closest('[hidden]')).toBeNull()
  expect(paint).toHaveBeenCalledOnce()
  expect(progression).toHaveBeenCalledOnce()
  dispose()
})

it('aborts both reads and rejects results delivered after disposal', async () => {
  let finishPaint!: (page: PaintHistoryPage) => void
  let finishProgression!: (page: ProgressionHistory) => void
  const paint = vi.fn((_before?: number, _signal?: AbortSignal) => new Promise<PaintHistoryPage>(resolve => { finishPaint = resolve }))
  const progression = vi.fn((_signal?: AbortSignal) => new Promise<ProgressionHistory>(resolve => { finishProgression = resolve }))
  const { root, dispose } = createRewardHistory({ paint, progression, snapshot }, vi.fn(), 'Back')
  dispose()
  expect(paint.mock.calls[0]?.[1]?.aborted).toBe(true)
  expect(progression.mock.calls[0]?.[0]?.aborted).toBe(true)
  finishPaint({ items: [] })
  finishProgression({ races: [{ raceId, xp: 50, newStars: 0 }], cups: [] })
  await Promise.resolve()
  expect(root.querySelector('[data-reward-id^="race:"]')).toBeNull()
})

it('refreshes the same history view and selected filter with new authoritative sources', async () => {
  const paint = vi.fn(async (): Promise<PaintHistoryPage> => ({ items: [] }))
  const progression = vi.fn(async (): Promise<ProgressionHistory> => ({ races: [], cups: [] }))
  const { root, refresh, dispose } = createRewardHistory({ paint, progression, snapshot }, vi.fn(), 'Back')
  const filter = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="reward-history-filter-collectibles"]'))
  filter.click()
  await vi.waitFor(() => expect(progression).toHaveBeenCalledOnce())
  const at = 500
  const week = PODIUM_CUP_START
  progression.mockResolvedValueOnce({ races: [], cups: [], outfits: [{ outfitId: 'blue:seasonal-foo', eventId: 'winter-quest' }],
    legacyCupGrants: [{ week, outfitId: weeklyCup(week).reward, at }], vintageCup: { week, title: 'Vintage Cup' } })
  refresh({ ...snapshot, ownedOutfits: ['blue:seasonal-foo'], vintageSkin: 'owned' })
  await vi.waitFor(() => expect(root.textContent).toContain('winter-quest'))
  expect(root.textContent).toContain('Retired participation reward')
  expect(root.textContent).toContain(new Date(at).toLocaleString())
  expect(root.textContent).toContain('Qualifying Vintage Cup')
  expect(filter.getAttribute('aria-pressed')).toBe('true')
  expect(paint).toHaveBeenCalledTimes(2)
  expect(progression).toHaveBeenCalledTimes(2)
  dispose()
})


it('keeps shared receipt failure and retry visible when filtering collectibles', async () => {
  const paint = vi.fn(async (): Promise<PaintHistoryPage> => ({ items: [] }))
  const progression = vi.fn<() => Promise<ProgressionHistory>>()
    .mockRejectedValueOnce(new Error('Reward receipts temporarily unavailable'))
    .mockResolvedValueOnce({ races: [], cups: [], legacyCupGrants: [
      { week: PODIUM_CUP_START, outfitId: weeklyCup(PODIUM_CUP_START).reward, at: 500 },
    ] })
  const { root, dispose } = createRewardHistory({ paint, progression, snapshot }, vi.fn(), 'Back')
  const filter = (id: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="reward-history-filter-${id}"]`))
  filter('collectibles').click()
  const retry = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="reward-history-retry"]'))
  await vi.waitFor(() => expect(retry.closest('[hidden]')).toBeNull())
  expect(root.textContent).toContain('Reward receipts temporarily unavailable')
  filter('paint').click()
  expect(retry.closest('[hidden]')).not.toBeNull()
  filter('collectibles').click()
  retry.click()
  await vi.waitFor(() => expect(root.querySelector('[data-reward-id^="legacy-cup:"]')).not.toBeNull())
  expect(retry.hidden).toBe(true)
  expect(filter('collectibles').getAttribute('aria-pressed')).toBe('true')
  expect(progression).toHaveBeenCalledTimes(2)
  expect(paint).toHaveBeenCalledOnce()
  dispose()
})
