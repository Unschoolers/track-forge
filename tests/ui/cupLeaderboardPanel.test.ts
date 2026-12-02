// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'

it('loads explicitly, shows own best, and publishes only on a deliberate action', async () => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = {
    snapshot: () => ({ userId: '123' }),
    cupLeaderboard: vi.fn(async () => ({ entries: [row], personalBest: row })),
    publishCupResult: vi.fn(async () => ({ entries: [row], personalBest: row })),
  } as unknown as CloudProgressPort
  const run = { board: 'curated-v1' as const, difficulty: 'hard' as const, car: 'red' as const,
    rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 25000 })) }
  const panel = createCupLeaderboardPanel(cloud, 'hard', 'curated-v1', run, 'Test')
  expect(cloud.cupLeaderboard).not.toHaveBeenCalled()
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Your best: 30 pts'))
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-publish"]')?.click()
  await vi.waitFor(() => expect(cloud.publishCupResult).toHaveBeenCalledWith(run, 'Test', expect.any(AbortSignal)))
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Result published'))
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

it('filters boards and difficulty using accessible choices and confirms publication', async () => {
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
