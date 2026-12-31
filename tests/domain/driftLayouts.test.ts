import { describe, expect, it } from 'vitest'
import type { CarId } from '@/domain/model'
import { startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { driveClock } from '../../qa/visual/drift/clock'
import {
  circuit, driftTrack, MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS, normalizeDriftLayout, overlaps, road, sprint, type Layout,
} from '@/domain/race/driftLayouts'
import { driftCircuitInputs, driftSprintInputs, type DriftSegment } from '../fixtures/driftInputs'

function replay(layout: Layout, segments: readonly DriftSegment[], fps: number, car: CarId = 'blue') {
  const path = road(layout)
  expect(overlaps(path)).toBe(false)
  const clock = driveClock()
  const inputs = segments.flatMap(([ticks, steering, brake]) =>
    Array.from({ length: ticks }, (_, tick) => ({ throttle: 1, steering, braking: tick < brake })))
  let run = startDriftRun(path, car, layout.laps, layout.seconds)
  let exits = 0
  const tick = () => {
    const input = inputs[run.ticks]
    if (!input || run.status !== 'driving') return
    run = stepDriftRun(run, input)
    if (!run.progress.inBounds) exits++
  }
  for (let i = 0; i <= inputs.length * fps / 60; i++) clock.frame(i * 1000 / fps, tick)
  expect(exits).toBe(0)
  return run
}

describe('drift test drive', () => {
  it.each([30, 60, 120])('replays the complete S-bend without extra hairpin links at %i FPS', fps => {
    const run = replay(sprint, driftSprintInputs, fps)
    expect(run).toMatchObject({ status: 'finished', ticks: 605, course: { bendCount: 3 },
      progress: { gate: 4 }, score: { multiplier: 2, banked: 1130, pending: 0 } })
  })

  it.each([30, 60, 120])('carries Yellow through the hairpin at 2× without leaving the cones at %i FPS', fps => {
    const run = replay(sprint, [
      [97, 0, 0], [52, -1, 6], [23, 0, 0], [110, 0.95, 0], [23, 0, 0], [222, -0.79, 9], [93, 0, 0],
    ], fps, 'yellow')
    expect(run).toMatchObject({ status: 'finished', ticks: 616, progress: { gate: 4 },
      score: { multiplier: 2, banked: 1073, pending: 0, linkedCorners: [-1, 2, -3] } })
  })

  it.each([30, 60, 120])('requires two full laps and both start line crossings at %i FPS', fps => {
    const run = replay(circuit, driftCircuitInputs, fps)
    expect(run).toMatchObject({ status: 'finished', ticks: 1336, course: { bendCount: 2 },
      progress: { gate: 8, lap: 2 }, score: { banked: 1366, pending: 0 } })
  })

  it('replays a saved one-lap circuit and uses its custom deadline', () => {
    const points = circuit.points.map(({ x, y }) => ({ x, y }))
    const saved: unknown = JSON.parse(JSON.stringify({ routeKind: 'circuit', laps: 1, seconds: 20, points }))
    const layout = normalizeDriftLayout(saved)
    const run = replay(layout, driftCircuitInputs, 60)
    expect(run).toMatchObject({ status: 'finished', limitTicks: 1200, course: { closed: true, laps: 1 },
      progress: { gate: 4, lap: 1 } })
  })

  it('discards wall time during pause', () => {
    const clock = driveClock()
    let ticks = 0
    const tick = () => { ticks++ }
    clock.frame(0, tick)
    clock.frame(50, tick)
    clock.pause()
    clock.frame(20000, tick)
    expect(ticks).toBe(3)
  })
})

describe('saved Drift layouts', () => {
  it.each([sprint, circuit])('rehydrates moved controls as flat street and preserves $routeKind topology', preset => {
    const points = preset.points.map(({ x, y }, index) => ({
      x: index === 0 ? x + 0.25 : x, y, surface: 'grass', curve: 'corner', structure: 'bridge', id: 'forged',
    }))
    const layout = normalizeDriftLayout({ ...preset, points, terrain: 'forged', name: 'forged' })
    expect(layout).toEqual({ ...preset, points: preset.points.map((point, index) =>
      index === 0 ? { ...point, x: point.x + 0.25 } : point) })
    expect(road(layout).closed).toBe(preset.routeKind === 'circuit')
    const track = driftTrack(layout)
    expect(track).toMatchObject({ name: 'Drift', routeKind: preset.routeKind, terrain: { cells: [] } })
    expect(track.points).toHaveLength(preset.points.length + Number(preset.routeKind === 'circuit'))
    if (preset.routeKind === 'circuit') expect(track.points.at(-1)).toMatchObject({ x: points[0]?.x, y: points[0]?.y })
  })

  it.each([MIN_DRIFT_SECONDS, MAX_DRIFT_SECONDS])('accepts the %i-second deadline with ten circuit laps', seconds => {
    expect(normalizeDriftLayout({ ...circuit, laps: 10, seconds })).toMatchObject({ laps: 10, seconds })
  })

  it('accepts the minimum controls for both routes and starts a two-control sprint', () => {
    const sprintLayout = normalizeDriftLayout({ ...sprint, points: sprint.points.slice(0, 2) })
    const circuitLayout = normalizeDriftLayout({
      ...circuit, points: [{ x: 800, y: 150 }, { x: 1300, y: 900 }, { x: 300, y: 900 }], laps: 1,
    })
    expect(sprintLayout.points).toHaveLength(2)
    expect(circuitLayout.points).toHaveLength(3)
    const track = driftTrack(sprintLayout)
    expect(track.points).toHaveLength(2)
    expect(startDriftRun(road(sprintLayout), 'blue', 1, sprintLayout.seconds).status).toBe('driving')
  })

  it('accepts arbitrary control counts above the legacy presets', () => {
    const points = Array.from({ length: 45 }, (_, index) => {
      const row = Math.floor(index / 9)
      const column = index % 9
      return { x: 200 + (row % 2 ? 8 - column : column) * 145, y: 130 + row * 205 }
    })
    expect(normalizeDriftLayout({ ...sprint, points }).points).toHaveLength(45)
  })

  it.each([
    { layout: { ...sprint, points: [sprint.points[0]] }, message: 'sprint' },
    { layout: { ...circuit, points: circuit.points.slice(0, 2) }, message: 'circuit' },
  ])('rejects too few $message controls', ({ layout }) => {
    expect(() => normalizeDriftLayout(layout)).toThrow('Invalid drift point count')
  })

  it.each([
    { routeKind: 'sprint' }, { routeKind: undefined }, { routeKind: 'circuit' }, { laps: 2 },
    { seconds: MIN_DRIFT_SECONDS - 1 }, { seconds: MAX_DRIFT_SECONDS + 1 }, { seconds: 20.5 }, { seconds: '20' },
  ])('rejects invalid sprint settings %j', overrides => {
    expect(() => normalizeDriftLayout({ ...sprint, ...overrides })).toThrow()
  })

  it.each([0, 1.5, 11])('rejects %s circuit laps', laps => {
    expect(() => normalizeDriftLayout({ ...circuit, laps })).toThrow('Invalid drift lap count')
  })

  it.each([undefined, { x: NaN, y: 960 }, { x: 89, y: 960 }, { x: 295, y: 960 }])(
    'rejects missing, non-finite, out-of-bounds or overly close controls %j', point => {
      const points = [point, ...sprint.points.slice(1)]
      expect(() => normalizeDriftLayout({ ...sprint, points })).toThrow('Invalid drift')
    },
  )

  it('rejects a collapsed three-point loop and a sprint folded onto its start gate', () => {
    const a = { x: 180, y: 230 }
    const b = { x: 280, y: 230 }
    const c = { x: 380, y: 230 }
    expect(() => normalizeDriftLayout({ ...circuit, points: [a, b, c] })).toThrow('Drift sections overlap')
    expect(() => normalizeDriftLayout({ ...sprint, points: [a, b, a] })).toThrow('Invalid drift point placement')
  })

  it('rejects a long retraced stroke without expanding it into a sampled road', () => {
    const points = Array.from({ length: 4000 }, (_, i) => i % 2 ? { x: 1370, y: 800 } : { x: 210, y: 185 })
    expect(() => normalizeDriftLayout({ ...sprint, points })).toThrow('Drift sections overlap')
  })

  it('checks spacing between the last and first controls on a one-lap circuit', () => {
    const points = [...circuit.points.slice(0, -1), { x: 575, y: 860 }]
    expect(() => normalizeDriftLayout({ ...circuit, laps: 1, points })).toThrow('Invalid drift point placement')
  })

  it('rejects an edited route through a nonadjacent lane', () => {
    const points = sprint.points.map((point, index) => index === 10 ? { ...point, x: 842, y: 630 } : point)
    expect(() => normalizeDriftLayout({ ...sprint, points })).toThrow('Drift sections overlap')
  })
})
