// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { PLAYER_TUNING_REVISION } from '@/domain/race/playerTuningContract'
import { decodeTuningReport, renderTuningAnalytics } from '@/ui/admin/tuningAnalytics'
import { emptyTuningGroups, TUNING_DAY_MS as DAY, TUNING_WINDOWS, type TuningGroup, type TuningReport } from '@/domain/race/tuningAnalytics'
const now = 20_000 * DAY
const tuning = { revision: PLAYER_TUNING_REVISION, allocation: DEFAULT_PLAYER_BUILDS.blue } as const
const report: TuningReport = {
  report: 'tuning', caughtUpAt: now,
  windows: TUNING_WINDOWS.map(days => ({
    days,
    players: { race: 2, drift: days === 1 ? 0 : 1 },
    groups: emptyTuningGroups<TuningGroup>((mode, car) => {
      const tuned = car === 'blue' && (mode === 'race' || days !== 1) ? 1 : 0
      const stock = car === 'blue' && mode === 'race' ? 1 : 0
      return { mode, car, stock, players: tuned + stock,
        heat: Array.from({ length: mode === 'race' ? 5 : 4 }, () => [0, 0, 0, 0, tuned, 0, 0, 0, 0, 0]),
        top: tuned ? [{ players: 1, setup: mode === 'race' ? { mode, tuning } : { mode, tuning: DEFAULT_DRIFT_BUILD } }] : [] }
    }),
  })),
}

it('renders unique drivers and heatmap percentages, filters independently by car, discipline and window', () => {
  const root = renderTuningAnalytics(report)
  expect(root.textContent).toContain('Unique drivers')
  expect(root.querySelectorAll('tbody tr')).toHaveLength(5)
  expect(root.querySelector('td[aria-label*="5 points: 1 players (100%)"]')).not.toBeNull()
  root.querySelector<HTMLButtonElement>('[data-action="tuning-drift"]')?.click()
  expect(root.querySelectorAll('tbody tr')).toHaveLength(4)
  const range = root.querySelector<HTMLSelectElement>('[aria-label="Tuning period"]')
  if (!range) throw new Error('Missing range.')
  range.value = '1'
  range.dispatchEvent(new Event('change'))
  expect(root.textContent).toContain('No completed setups')
  range.value = '7'
  range.dispatchEvent(new Event('change'))
  const car = root.querySelector<HTMLSelectElement>('[aria-label="Tuning car"]')
  if (!car) throw new Error('Missing car.')
  car.value = 'red'
  car.dispatchEvent(new Event('change'))
  expect(root.textContent).toContain('No completed setups')
})

it('shows a pending snapshot explicitly and rejects incomplete reports', () => {
  expect(renderTuningAnalytics({ report: 'tuning', caughtUpAt: null, windows: [] }).textContent).toContain('Waiting for the first daily')
  expect(() => decodeTuningReport({ ...report, windows: report.windows.slice(1) })).toThrow()
})
