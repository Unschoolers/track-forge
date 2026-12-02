// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'

it('loads explicitly, shows own best, and never exposes a publication action', async () => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = {
    snapshot: () => ({ userId: '123' }),
    cupLeaderboard: vi.fn(async () => ({ entries: [row], personalBest: row })),
    publishCupResult: vi.fn(async () => ({ entries: [row], personalBest: row })),
  } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard', 'curated-v1')
  expect(cloud.cupLeaderboard).not.toHaveBeenCalled()
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Your best: 30 pts'))
  expect(panel.element.querySelector('[data-action="cup-board-publish"]')).toBeNull()
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-withdraw"]')?.hidden).toBe(false)
  panel.cleanup()
})


it('browses archived weekly standings and keeps historical reward recovery available', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const now = Date.UTC(2026, 11, 7)
    vi.setSystemTime(now)
    const week = now / 86400000
    const row = { name: 'Test', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
    const load = vi.fn(async () => ({ entries: [row], personalBest: row }))
    const claim = vi.fn(async () => ({ entries: [row], personalBest: row, weeklyReward: 'blue:world-cup-racer' }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, claimWeeklyCupReward: claim } as unknown as CloudProgressPort
    const panel = createCupLeaderboardPanel(cloud, 'hard', 'weekly-v1')
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.click()
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith('weekly-v1', 'hard', expect.any(AbortSignal), week - 7))
    await vi.waitFor(() => expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-claim"]')?.hidden).toBe(false))
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-claim"]')?.click()
    await vi.waitFor(() => expect(claim).toHaveBeenCalledWith(week - 7, 'hard', expect.any(AbortSignal)))
    panel.cleanup()
  } finally { vi.useRealTimers() }
})

it('filters boards and difficulty using accessible choices', async () => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const load = vi.fn(async () => ({ entries: [row], personalBest: row }))
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'normal')
  expect(panel.element.querySelector('select')).toBeNull()
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-classic-v1"]')?.click()
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-difficulty-hard"]')?.click()
  expect(panel.element.querySelector('[data-action="cup-board-classic-v1"]')?.getAttribute('aria-pressed')).toBe('true')
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
  await vi.waitFor(() => expect(load).toHaveBeenCalledWith('classic-v1', 'hard', expect.any(AbortSignal), undefined))
  panel.cleanup()
})
