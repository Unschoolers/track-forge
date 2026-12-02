// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { CUP_RANKING } from '@/domain/race/cupLeaderboard'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'

it('loads automatically, shows own best, and never exposes a publication action', async () => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = {
    snapshot: () => ({ userId: '123' }),
    cupLeaderboard: vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row })),
    publishCupResult: vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row })),
  } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard', 'curated-v1')
  expect(cloud.cupLeaderboard).toHaveBeenCalledTimes(1)
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Your best: 12,500 score'))
  expect(panel.element.querySelector('[data-action="cup-board-publish"]')).toBeNull()
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-withdraw"]')?.hidden).toBe(false)
  panel.cleanup()
})


it('browses archived weekly standings without a claim button', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const now = Date.UTC(2026, 11, 7)
    vi.setSystemTime(now)
    const week = now / 86400000
    const row = { name: 'Test', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
    const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row }))
    const claim = vi.fn(async () => ({ entries: [row], personalBest: row, weeklyReward: 'blue:world-cup-racer' }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, claimWeeklyCupReward: claim } as unknown as CloudProgressPort
    const panel = createCupLeaderboardPanel(cloud, 'hard', 'weekly-v2')
    await vi.waitFor(() => expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.disabled).toBe(false))
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.click()
      await vi.waitFor(() => expect(load).toHaveBeenCalledWith('weekly-v2', 'normal', expect.any(AbortSignal), week - 7))
    expect(panel.element.querySelector('[data-action="cup-week-claim"]')).toBeNull()
    expect(panel.element.querySelector<HTMLElement>('[aria-label="Cup difficulty"]')?.hidden).toBe(true)
    expect(claim).not.toHaveBeenCalled()
    panel.cleanup()
  } finally { vi.useRealTimers() }
})

it('opens and withdraws a legacy weekly result from an archived week and difficulty', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    const now = Date.UTC(2026, 11, 7)
    vi.setSystemTime(now)
    const week = now / 86400000 - 7
    const row = { name: 'Test', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
    const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row }))
    const withdraw = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [], personalBest: null }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, withdrawCupResult: withdraw } as unknown as CloudProgressPort
    const panel = createCupLeaderboardPanel(cloud, 'hard')
    const legacy = panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-legacy-weekly"]')

    expect(panel.element.querySelector('[data-action="cup-board-weekly-v2"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(legacy?.hidden).toBe(false)
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Your best:'))
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.click()
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith('weekly-v2', 'normal', expect.any(AbortSignal), week))
    expect(legacy?.hidden).toBe(false)
    legacy?.click()
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith('weekly-v1', 'hard', expect.any(AbortSignal), week))
    expect(panel.element.querySelector('[data-action="cup-board-weekly-v2"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(panel.element.textContent).toContain('Legacy AI Weekly Cup')
    expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-withdraw"]')?.hidden).toBe(false)
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-withdraw"]')?.click()
    await vi.waitFor(() => expect(withdraw).toHaveBeenCalledWith('weekly-v1', 'hard', expect.any(AbortSignal), week))
    panel.cleanup()
  } finally {
    confirm.mockRestore()
    vi.useRealTimers()
  }
})

it('withdraws a legacy weekly result from the current week', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    const now = Date.UTC(2026, 11, 7)
    vi.setSystemTime(now)
    const week = now / 86400000
    const row = { name: 'Test', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
    const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row }))
    const withdraw = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [], personalBest: null }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, withdrawCupResult: withdraw } as unknown as CloudProgressPort
    const panel = createCupLeaderboardPanel(cloud, 'hard')
    const legacy = panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-legacy-weekly"]')

    await vi.waitFor(() => expect(panel.element.textContent).toContain('Your best:'))
    expect(legacy?.hidden).toBe(false)
    legacy?.click()
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith('weekly-v1', 'hard', expect.any(AbortSignal), week))
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-withdraw"]')?.click()
    await vi.waitFor(() => expect(withdraw).toHaveBeenCalledWith('weekly-v1', 'hard', expect.any(AbortSignal), week))
    panel.cleanup()
  } finally {
    confirm.mockRestore()
    vi.useRealTimers()
  }
})

it('refreshes after an acknowledged withdrawal and keeps success when the ranking refresh fails', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const row = { name: 'Test', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
  const load = vi.fn()
    .mockResolvedValueOnce({ ranking: CUP_RANKING, entries: [row], personalBest: row })
    .mockRejectedValueOnce(new Error('Leaderboard read failed.'))
  const withdraw = vi.fn(async () => ({ accepted: true as const, action: 'withdraw' as const }))
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, withdrawCupResult: withdraw } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard', 'curated-v1')
  try {
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Your best:'))
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-withdraw"]')?.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Result removed, but the leaderboard could not refresh.'))
    expect(withdraw).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledTimes(2)
    expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.hidden).toBe(false)
  } finally {
    panel.cleanup()
    confirm.mockRestore()
  }
})

it('filters boards and difficulty using accessible choices', async () => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row }))
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'normal')
  expect(panel.element.querySelector('select')).toBeNull()
  await vi.waitFor(() => expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-classic-v1"]')?.disabled).toBe(false))
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-classic-v1"]')?.click()
  await vi.waitFor(() => expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-difficulty-hard"]')?.disabled).toBe(false))
  panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-difficulty-hard"]')?.click()
  expect(panel.element.querySelector('[data-action="cup-board-classic-v1"]')?.getAttribute('aria-pressed')).toBe('true')
  await vi.waitFor(() => expect(load).toHaveBeenCalledWith('classic-v1', 'hard', expect.any(AbortSignal), undefined))
  panel.cleanup()
})

it('renders equal rounded scores with separate exact-time ranks and ignores local placement points', async () => {
  const first = { name: 'Fast', car: 'red' as const, points: 18, timeMs: 60000, mine: false }
  const second = { name: 'Slow', car: 'blue' as const, points: 30, timeMs: 60001, mine: true }
  const tied = { ...second, name: 'Tied', points: 6, mine: false }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [first, second, tied], personalBest: second,
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard')
  await vi.waitFor(() => expect(panel.element.querySelectorAll('.cup-track-row')).toHaveLength(3))
  expect([...panel.element.querySelectorAll('.cup-track-name')].map(node => node.textContent)).toEqual(['1. Fast · red', '2. Slow (You) · blue', '2. Tied · blue'])
  expect(panel.element.textContent).toContain('16,666 score')
  panel.cleanup()
})

it('does not present an older server points-first board as a time-ranked leaderboard', async () => {
  const row = { name: 'Old', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({ entries: [row], personalBest: row })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard')
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Leaderboard scoring update pending'))
  expect(panel.element.querySelectorAll('.cup-track-row')).toHaveLength(0)
  panel.cleanup()
})

it('shows worldwide rank even outside the top 25', async () => {
  const row = { name: 'Me', car: 'blue' as const, points: 30, timeMs: 108150, mine: true }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [], personalBest: row, personalRank: 1576, totalPlayers: 12480,
    neighbors: [{ ...row, name: 'Ahead', mine: false, rank: 1575, timeMs: 108140 }],
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'hard')
  await vi.waitFor(() => expect(panel.element.textContent).toContain('#1,576'))
  expect(panel.element.textContent).toContain('12,480 racers')
  expect(panel.element.textContent).toContain('1,575. Ahead')
  expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.hidden).toBe(true)
  panel.cleanup()
})
