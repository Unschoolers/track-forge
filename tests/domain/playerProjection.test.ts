import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createRace } from '@/domain/race/raceFactory'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import { PLAYER_ROUTE_WINDOW } from '@/domain/race/raceVehicleStepper'
import { isLocalPlayerProjection } from '../../qa/lanes/playerProjection'
import { requireFixture } from '../fixtures/requireFixture'

const track = createStarterTrack(asTrackId('local-projection'), 1)
const path = buildRoadPath(track.points, track.terrain)
const race = createRace({ path, playerCar: 'blue', difficulty: 'hard', laps: 1 })
const vehicle = requireFixture(race.vehicles[0])

describe('local player projection evidence', () => {
  it('accepts an actual local nearest-point switch and rejects forged indices or progress', () => {
    const index = 50
    const a = requireFixture(path.points[index])
    const b = requireFixture(path.points[index + 1])
    const before = { ...vehicle, x: a.x, y: a.y, pathIndex: index, speed: 400 }
    const after = { ...before, x: b.x, y: b.y, pathIndex: index + 1 }
    const dt = 1 / 60
    expect(getVehicleStepContext(path, { ...after, pathIndex: index },
      undefined, PLAYER_ROUTE_WINDOW).nearest.index).toBe(index + 1)
    expect(isLocalPlayerProjection(path, before, after, { dt, crossedGate: false, window: PLAYER_ROUTE_WINDOW })).toBe(true)
    for (const invalid of [
      { ...after, pathIndex: index + 8 },
      { ...after, pathIndex: index + 30 },
      { ...after, x: after.x + 200 },
      { ...after, nextSector: before.nextSector + 1 },
      { ...after, lap: before.lap + 1 },
      { ...after, finishedAt: 1 },
      { ...after, player: false },
    ]) expect(isLocalPlayerProjection(path, before, invalid, { dt, crossedGate: false, window: PLAYER_ROUTE_WINDOW })).toBe(false)
    expect(isLocalPlayerProjection(path, before, after, { dt, crossedGate: true, window: PLAYER_ROUTE_WINDOW })).toBe(false)
  })
})
