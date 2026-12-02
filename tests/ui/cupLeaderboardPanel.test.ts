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
  panel.cleanup()
})
