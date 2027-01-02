// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { summarizeTuning } from '../../apps/api/src/admin/tuningAnalytics'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { PLAYER_TUNING_REVISION } from '@/domain/race/playerTuningContract'
import { decodeTuningReport, renderTuningAnalytics } from '@/ui/admin/tuningAnalytics'
import { TUNING_DAY_MS as DAY } from '@/domain/race/tuningAnalytics'
const now = 20_000 * DAY
const tuning = { revision: PLAYER_TUNING_REVISION, allocation: DEFAULT_PLAYER_BUILDS.blue }
const report = summarizeTuning([
  [{ mode: 'race', car: 'blue', at: now, tuning }, { mode: 'drift', car: 'blue', at: now - 2 * DAY, tuning: DEFAULT_DRIFT_BUILD }],
  [{ mode: 'race', car: 'blue', at: now, tuning: null }],
], now)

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
