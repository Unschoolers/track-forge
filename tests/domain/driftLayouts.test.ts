import { describe, expect, it } from 'vitest'
import type { CarId } from '@/domain/model'
import { startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { driveClock } from '../../qa/visual/drift/clock'
import { circuit, overlaps, road, sprint, type Layout } from '@/domain/race/driftLayouts'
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

  it('rejects an edited route through a nonadjacent lane', () => {
    const points = sprint.points.map((p, i) => i === 10 ? { ...p, x: 842, y: 630 } : p)
    expect(overlaps(road({ ...sprint, points }))).toBe(true)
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
