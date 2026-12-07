// @vitest-environment node
import { expect, it } from 'vitest'
import { createLaneScenarios, prepareLanePath } from '../../qa/lanes/scenarios'
import { runLaneCheck } from '../../qa/lanes/simulation'

// The direct vehicle-step contract in aiDriver.test.ts covers profile selection.
it('finishes the Hard solo hairpin cleanly within the original budget', () => {
  const track = createLaneScenarios().find(({ id }) => id === 'hairpin')
  if (!track) throw new Error('Missing authored hairpin fixture')
  const path = prepareLanePath(track)
  const options = {
    path, trackName: track.name, seed: 11,
    difficulty: 'hard' as const, car: 'blue' as const,
    mode: 'solo' as const, reversed: false, laps: 1, seconds: 45,
  }

  const baseline = runLaneCheck(options)
  expect(baseline.stoppedReason).toBe('finished')
  expect(baseline.vehicles[0]?.recoveries).toBe(0)
  expect(Number.isFinite(baseline.vehicles[0]?.finishedAt)).toBe(true)
}, 60_000)
