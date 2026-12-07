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
