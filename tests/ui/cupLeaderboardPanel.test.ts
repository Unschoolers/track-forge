// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { CUP_RANKING } from '@/domain/race/cupLeaderboard'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'

it('loads explicitly, shows own best, and publishes only on a deliberate action', async () => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = {
    snapshot: () => ({ userId: '123' }),
    cupLeaderboard: vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row })),
    publishCupResult: vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row })),
  } as unknown as CloudProgressPort
  const run = { board: 'curated-v1' as const, difficulty: 'hard' as const, car: 'red' as const,
    rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 25000 })) }
  const panel = createCupLeaderboardPanel(cloud, 'hard', 'curated-v1', run, 'Test')
  expect(panel.element.textContent).toContain('Cup Score: 13,333 · 01:15.000')
  expect(cloud.cupLeaderboard).not.toHaveBeenCalled()
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Your best: 12,500 score'))
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-publish"]')?.click()
  await vi.waitFor(() => expect(cloud.publishCupResult).toHaveBeenCalledWith(run, 'Test', expect.any(AbortSignal)))
  panel.cleanup()
})


it('browses archived weekly standings and disables publication of an ended championship', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const now = Date.UTC(2026, 11, 7)
    vi.setSystemTime(now)
    const week = now / 86400000
    const load = vi.fn(async () => ({ entries: [], personalBest: null }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, publishCupResult: vi.fn() } as unknown as CloudProgressPort
    const panel = createCupLeaderboardPanel(cloud, 'hard', 'weekly-v1')
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.click()
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith('weekly-v1', 'hard', expect.any(AbortSignal), week - 7))
    panel.cleanup()
    const oldRun = { board: 'weekly-v1' as const, week: week - 7, difficulty: 'hard' as const, car: 'blue' as const,
      rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 25000 })) }
    const old = createCupLeaderboardPanel(cloud, 'hard', 'weekly-v1', oldRun)
    expect(old.element.querySelector<HTMLButtonElement>('[data-action="cup-board-publish"]')?.disabled).toBe(true)
    expect(old.element.textContent).toContain('Publication is closed')
    old.cleanup()
  } finally { vi.useRealTimers() }
})

it('renders equal rounded scores with separate exact-time ranks and ignores local placement points', async () => {
  const first = { name: 'Fast', car: 'red' as const, points: 18, timeMs: 60000, mine: false }
  const second = { name: 'Slow', car: 'blue' as const, points: 30, timeMs: 60001, mine: true }
  const tied = { ...second, name: 'Tied', points: 6, mine: false }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [first, second, tied], personalBest: second,
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard')
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
  await vi.waitFor(() => expect(panel.element.querySelectorAll('.cup-track-row')).toHaveLength(3))
  expect([...panel.element.querySelectorAll('.cup-track-name')].map(node => node.textContent)).toEqual(['1. Fast · red', '2. Slow (You) · blue', '2. Tied · blue'])
  expect(panel.element.textContent).toContain('16,666 score')
  panel.cleanup()
})

it('does not present an older server points-first board as a time-ranked leaderboard', async () => {
  const row = { name: 'Old', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({ entries: [row], personalBest: row })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard')
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Leaderboard scoring update pending'))
  expect(panel.element.querySelectorAll('.cup-track-row')).toHaveLength(0)
  panel.cleanup()
})
