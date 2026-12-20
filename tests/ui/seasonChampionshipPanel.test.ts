// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { SEASON_CHAMPIONSHIP, type ChampionshipStandings } from '@/domain/race/seasonChampionship'
import { createSeasonChampionshipPanel, renderChampionshipStandings } from '@/ui/components/seasonChampionshipPanel'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'

const results = [
  { week: 20815, place: 1, points: 25, counted: true },
  { week: 20822, place: 2, points: 18, counted: true },
  { week: 20829, place: 3, points: 15, counted: true },
  { week: 20836, place: 4, points: 12, counted: false },
]
const leader = { name: 'Leader', rank: 1, total: 58, mine: false, results }
const mine = { name: 'You', rank: 2, total: 43, mine: true, results: results.slice(0, 2) }
const final: ChampionshipStandings = {
  seasonId: SEASON_CHAMPIONSHIP.id,
  cups: SEASON_CHAMPIONSHIP.weeks.map(week => ({ week, status: 'settled', title: 'Cup', endsAt: Date.UTC(2027, 0, 18) })),
  entries: [leader, mine],
  mine,
  final: true,
}

it('shows the title trophy, my gap, and dropped results on the final board', () => {
  const standings = renderChampionshipStandings(final)
  expect(standings.textContent).toContain('Season champion')
  expect(standings.querySelector('svg')).not.toBeNull()
  expect(standings.textContent).toContain('15 points behind')
  expect(standings.textContent).toContain('12 pts (dropped)')
})

it('loads on demand and shows a retry when the request fails', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(final)
  const cloud = { snapshot: () => ({ userId: '222' }), seasonChampionship: load } as unknown as CloudProgressPort
  const panel = createSeasonChampionshipPanel(cloud)
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Could not load'))
  panel.element.querySelector('button')?.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Season champion'))
  expect(load).toHaveBeenCalledTimes(2)
  panel.cleanup()
})

it('keeps partial standings provisional while a selected Cup settles', () => {
  const cups = final.cups.map(cup => cup.week === 20836 ? { ...cup, status: 'settling' as const } : cup)
  const partial = renderChampionshipStandings({ ...final, cups, final: false })
  expect(partial.textContent).toContain('3 of 4 Cups settled')
  expect(partial.textContent).toContain('Finalizing')
  expect(partial.textContent).not.toContain('Season champion')
})
