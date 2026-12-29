// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { compareSectors, type RaceCoaching } from '@/application/race/raceCoaching'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createRaceCoaching } from '@/ui/components/raceCoaching'
import { trainingPreview, sectorResultPreview } from '../../qa/visual/menus/analysis'
import { activate, track } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const route = createRace({ path: new TrackGeometryService().get(track).path, playerCar: 'blue', difficulty: 'normal',
  laps: 2, startRatio: .42, reversed: true, recoveryCheckpoints: [.15, .65] })
const splits = [3, 5, 9, 12, 15, 17].map((time, i) => ({ lap: Math.floor(i / 3), gate: i % 3 + 1, time }))
const target = [2, 4, 7, 9, 10, 16]
const laps = requireFixture(compareSectors(route, splits, target, 17, 16))
const coaching: RaceCoaching = { route, laps, origin: 'creator', estimated: false }

it('compares sectors rather than cumulative gaps through a reversed start and lap boundary', () => {
  expect(laps.map(lap => lap.map(s => s.delta))).toEqual([[1, 0, 1], [1, 2, -4]])
  const [first, second, last] = requireFixture(laps[0])
  expect(first?.from).toBe(route.startPathIndex)
  expect(second?.from).toBeLessThan(requireFixture(second).to)
  expect(last?.to).toBe(route.startPathIndex)
  const view = createRaceCoaching(coaching)
  expect(view.querySelector('.sector-title')?.textContent).toContain('Lap 2 of 2 · Sector 2')
  const road = view.querySelector('.sector-map-line.selected')?.getAttribute('d')
  const start = requireFixture(second).from
  const point = requireFixture(route.path.points[start - 1])
  expect(road).toContain(`L ${point.x} ${point.y}`)
  expect(road).toContain(`L ${route.path.points.at(-1)?.x} ${route.path.points.at(-1)?.y}`)
  expect(view.querySelector('.sector-times')?.textContent).toContain('Creator ghost')
  activate(view, 'analysis-ahead')
  expect(view.querySelector('.sector-title')?.textContent).toContain('CP 2 → Finish')
  expect(view.querySelector('.sector-times')?.textContent).toContain('−4.000 s')
  activate(view, 'analysis-next')
  expect(view.querySelector('.sector-title')?.textContent).toContain('Lap 1 of 2 · Sector 1')
  activate(view, 'analysis-previous')
  expect(view.querySelector('.sector-title')?.textContent).toContain('Lap 2 of 2 · Sector 3')
  activate(view, 'analysis-behind')
  expect(view.querySelector('.sector-times')?.textContent).toContain('+2.000 s')
})

it('rejects truncated, misaligned and invalid clocks and never attributes a loss to a tie', () => {
  for (const invalid of [target.slice(1), [1, 2, 3, 4, 5, 6], [2, 2, 7, 9, 10, 16], [2, 3, NaN, 9, 10, 16]]) {
    expect(compareSectors(route, splits, invalid, 17, 16)).toBeUndefined()
  }
  expect(compareSectors(route, splits.map(s => ({ ...s, lap: 0 })), target, 17, 16)).toBeUndefined()
  const equal = requireFixture(compareSectors(route, splits, splits.map(s => s.time), 17, 17))
  const view = createRaceCoaching({ ...coaching, estimated: true, laps: equal })
  expect(view.querySelector('.sector-highlights')?.childElementCount).toBe(0)
  expect(view.textContent).toContain('estimated')
})

it('renders the map only on demand, preserves navigation and distinguishes tuning from the rival gap', () => {
  const screen = trainingPreview(false)
  expect(screen.querySelector('svg.sector-map')).toBeNull()
  expect(screen.querySelector('.setup-gap')?.textContent).toBe('−418 ms vs previous setup')
  activate(screen, 'race-details')
  expect(screen.querySelectorAll('svg.sector-map .sector-map-line')).toHaveLength(5)
  expect(screen.querySelector('.setup-comparison')?.textContent).toContain('Top speed5 → 7')
  expect(screen.querySelector('.setup-comparison')?.textContent).not.toContain('Acceleration')
  expect(screen.querySelector('.sector-times')?.textContent).toContain('Cup rival')
  activate(screen, 'close-race-details')
  activate(screen, 'race-details')
  expect(screen.querySelectorAll('svg.sector-map')).toHaveLength(1)
  expect(screen.querySelector('[data-action="retry-cup-training"]')).toBeTruthy()
})

it('offers practice for the selected solo sector and labels its standing start separately', () => {
  const selected: number[] = []
  const screen = trainingPreview(true, gate => selected.push(gate))
  activate(screen, 'practice-sector')
  activate(screen, 'analysis-ahead')
  activate(screen, 'practice-sector')
  expect(selected).toEqual([4, 5])
  expect(trainingPreview(true).querySelector('[data-action="practice-sector"]')).toBeNull()
  const result = sectorResultPreview()
  expect(result.textContent).toContain('Standing start')
  expect(result.querySelector('[data-action="return-to-full-race"]')).toBeTruthy()
})
