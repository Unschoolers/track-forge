import { expect, it } from 'vitest'
import { road, sprint } from '@/domain/race/driftLayouts'
import { startDriftRun } from '@/domain/race/driftRun'
import { adaptiveDriftControls, type DriftControls } from '../../qa/lanes/driftGarageInputs'
import { searchProfiles, validationProfiles } from '../../qa/lanes/driftSearchProfiles'
import { requireFixture } from '../fixtures/requireFixture'

const start = startDriftRun(road(sprint), 'red', sprint.laps, sprint.seconds)

// Feed the same positions, headings, speed changes and corner durations to
// every controller so identity can be checked independently of lap scores.
const observations = Array.from({ length: 180 }, (_, ticks) => {
  const cursor = Math.floor(ticks / 4)
  const { start: position, delta } = requireFixture(start.course.segments[cursor])
  const angle = Math.atan2(delta.y, delta.x) + (ticks % 12 - 6) / 20
  const speed = 180 + ticks % 90
  const driftContact = { sliding: ticks % 3 === 0, heldSeconds: 0, direction: 1, rearSlip: 0.2 }
  return {
    ...start, ticks,
    driver: { ...start.driver, ...position, angle, speed, driftContact },
    progress: { ...start.progress, cursor, corner: ticks < 90 ? 1 : -1 },
  }
})

function inputsFor(profile: DriftControls) {
  const drive = profile.begin()
  return observations.map(drive)
}

it('adds separate 24-driver search and 48-driver validation panels beside the 10 archived drivers', () => {
  expect(searchProfiles).toHaveLength(24)
  expect(validationProfiles).toHaveLength(48)
  expect(adaptiveDriftControls).toHaveLength(10)

  const drivers = [...adaptiveDriftControls, ...searchProfiles, ...validationProfiles]
  expect(new Set(drivers.map(driver => driver.name)).size).toBe(drivers.length)

  // Automatic acceleration replaces the requested throttle.
  const traces = drivers.map(driver => JSON.stringify(inputsFor(driver).map(({ steering, braking }) => [steering, braking])))
  expect(new Set(traces).size).toBe(drivers.length)
})

it('resets feedback per attempt and requests binary manual throttle', () => {
  for (const profile of [...searchProfiles, ...validationProfiles]) {
    const trace = inputsFor(profile)
    expect(inputsFor(profile)).toEqual(trace)
    expect(new Set(trace.map(input => input.throttle))).toEqual(new Set([0, 1]))
  }
})
