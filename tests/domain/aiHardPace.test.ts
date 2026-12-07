// @vitest-environment node
import { expect, it } from 'vitest'
import { createLaneScenarios, prepareLanePath } from '../../qa/lanes/scenarios'
import { runLaneCheck } from '../../qa/lanes/simulation'
import { requireFixture } from '../fixtures/requireFixture'

it('completes an authored hairpin cleanly on Normal', () => {
  const track = requireFixture(createLaneScenarios().find(({ id }) => id === 'hairpin'))
  const path = prepareLanePath(track)
  {
    const run = runLaneCheck({
      path, trackName: track.name, seed: 11,
      difficulty: 'normal', car: 'blue', mode: 'solo', reversed: false, seconds: 45, laps: 1,
    })

    expect(run.stoppedReason).toBe('finished')
    const vehicle = requireFixture(run.vehicles[0])
    expect(vehicle.recoveries).toBe(0)
    expect(Number.isFinite(vehicle.finishedAt)).toBe(true)
  }
})


it.each([false, true])('keeps Hard traffic on the hairpin circuit in reverse=%s', (reversed) => {
  const track = requireFixture(createLaneScenarios().find(({ id }) => id === 'hairpin'))
  const run = runLaneCheck({
    path: prepareLanePath(track), trackName: track.name, seed: 1,
    difficulty: 'hard', car: 'blue', mode: 'traffic', reversed, seconds: 45, laps: 1,
  })
  expect(run.stoppedReason).toBe('finished')
  expect(run.vehicles[0]?.finishedAt).not.toBeNull()
  expect(Number.isFinite(run.vehicles[0]?.finishedAt)).toBe(true)
  expect(run.issues.filter(issue => issue.code === 'invalid-state')).toEqual([])
  expect(run.vehicles.reduce((total, vehicle) => total + vehicle.recoveries, 0)).toBeLessThanOrEqual(3)
})
