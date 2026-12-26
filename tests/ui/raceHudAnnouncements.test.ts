import { expect, it } from 'vitest'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { RaceHudAnnouncements } from '@/ui/screens/raceHudAnnouncements'

function snapshot(position: number, lap = 1): RaceSessionSnapshot {
  return {
    track: null, setup: { car: 'blue', difficulty: 'normal', laps: 3 },
    state: null, standings: [], result: null,
    telemetry: { phase: 'running', countdown: 0, elapsed: 65, position, vehicleCount: 4, lap, totalLaps: 3 },
  }
}

it('ignores transient ranks, confirms stable gains, and prioritizes the final lap', () => {
  const announcements = new RaceHudAnnouncements()
  expect(announcements.update(snapshot(2), 0)).toBeNull()
  for (let frame = 1; frame <= 20; frame++) {
    expect(announcements.update(snapshot(frame % 2 ? 1 : 2), frame * 100)).toBeNull()
  }
  expect(announcements.update(snapshot(1), 2100)).toBeNull()
  expect(announcements.update(snapshot(1), 2699)).toBeNull()
  expect(announcements.update(snapshot(1), 2700)?.kind).toBe('lead')
  expect(announcements.update(snapshot(2), 2750)).toBeNull()
  expect(announcements.update(snapshot(1), 2900)).toBeNull()
  expect(announcements.update(snapshot(1), 4500)).toBeNull()
  expect(announcements.update(snapshot(2, 2), 4600)?.kind).toBe('lap')
  expect(announcements.update(snapshot(1, 2), 4700)).toBeNull()
  expect(announcements.update(snapshot(1, 2), 5300)).toBeNull()
  expect(announcements.isActive(5300)).toBe(true)
})

it('announces each completed circuit lap once with the actual lap count', () => {
  const announcements = new RaceHudAnnouncements()
  const fourLaps = (lap: number): RaceSessionSnapshot => ({
    ...snapshot(2, lap),
    telemetry: { ...snapshot(2, lap).telemetry, totalLaps: 4 },
  })
  expect(announcements.update(fourLaps(0), 0)).toBeNull()
  expect(announcements.update(fourLaps(1), 100)).toMatchObject({
    title: 'LAP 2', detail: 'LAP 2 / 4', kind: 'lap',
  })
  expect(announcements.update(fourLaps(1), 200)).toBeNull()
  expect(announcements.update(fourLaps(2), 300)?.title).toBe('LAP 3')
  expect(announcements.update(fourLaps(3), 400)).toMatchObject({
    label: 'FINAL LAP', title: 'FINAL LAP!', detail: 'LAP 4 / 4',
  })
})

it('does not announce a finish or a point-to-point route as a lap crossing', () => {
  const announcements = new RaceHudAnnouncements()
  const pointToPoint = (lap: number): RaceSessionSnapshot => ({
    ...snapshot(1, lap),
    telemetry: { ...snapshot(1, lap).telemetry, routeKind: 'point-to-point' },
  })
  announcements.update(pointToPoint(1), 0)
  expect(announcements.update(pointToPoint(2), 100)).toBeNull()
  announcements.reset()
  announcements.update(snapshot(1, 2), 200)
  expect(announcements.update(snapshot(1, 3), 300)).toBeNull()
})

it('suppresses competitive race announcements in unlimited Cup training', () => {
  const announcements = new RaceHudAnnouncements()
  const training = (lap: number): RaceSessionSnapshot => ({
    ...snapshot(1, lap),
    setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'time-trial', cupTraining: true },
  })
  expect(announcements.update(training(1), 0)).toBeNull()
  expect(announcements.update(training(2), 100)).toBeNull()
  expect(announcements.update(training(3), 200)).toBeNull()
})
