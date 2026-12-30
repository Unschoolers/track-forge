import { describe, expect, it } from 'vitest'
import { startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { driveClock } from '../../qa/visual/drift/clock'
import { circuit, overlaps, road, sprint, type Layout } from '../../qa/visual/drift/layouts'

type Segment = readonly [ticks: number, steering: number, brakeTicks?: number]
const sBend: Segment[] = [[90, 0], [52, -1, 6], [18, 0], [93, 1, 6], [44, 0], [211, -1, 6], [90, 0]]
const laps: Segment[] = [[100, 0], [189, -1, 6], [117, 0], [194, -1, 6], [106, 0], [192, -1, 6],
  [108, 0], [192, -1, 6], [110, 0]]

function replay(layout: Layout, segments: Segment[], fps: number) {
  const path = road(layout)
  expect(overlaps(path)).toBe(false)
  const clock = driveClock()
  const inputs = segments.flatMap(([ticks, steering, brake = 0]) =>
    Array.from({ length: ticks }, (_, tick) => ({ throttle: 1, steering, braking: tick < brake })))
  let run = startDriftRun(path, 'blue', layout.laps, layout.seconds)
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
    const run = replay(sprint, sBend, fps)
    expect(run).toMatchObject({ status: 'finished', ticks: 576, course: { bendCount: 3 },
      progress: { gate: 4 }, score: { multiplier: 2, banked: 858, pending: 0 } })
  })

  it('requires two full laps, including both start line crossings', () => {
    const run = replay(circuit, laps, 120)
    expect(run).toMatchObject({ status: 'finished', ticks: 1277, course: { bendCount: 2 },
      progress: { gate: 8, lap: 2 }, score: { banked: 1166 } })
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
