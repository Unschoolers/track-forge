import { describe, expect, it } from 'vitest'
import { defensiveLine, preferredPassSide, readCornerTraffic } from '@/domain/race/ai/cornerTraffic'
import { choosePassingLane } from '@/domain/race/ai/lanePlanner'
import { getTrafficState } from '@/domain/race/ai/traffic'
import { createRace } from '@/domain/race/raceFactory'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { requireFixture } from '../fixtures/requireFixture'

const track = createStarterTrack(asTrackId('corner-traffic'), 1)
const path = buildRoadPath(track.points, track.terrain)
const race = createRace({ path, playerCar: 'blue', difficulty: 'hard', laps: 2 })
const rival = { ...requireFixture(race.vehicles[1]), pathIndex: 120, lane: 0, speed: 160 }
const human = { ...requireFixture(race.vehicles[0]), pathIndex: 160, lane: 0, speed: 120 }
const entry = { phase: 'approach' as const, turnSign: 1, reversal: false, drifting: false, exitTraction: 1 }
const corner = readCornerTraffic(entry, false)

describe('human traffic on corner entry', () => {
  it('sets up the exit when clear, and gives up the outside when occupied', () => {
    const traffic = getTrafficState(rival, [human], 1000)
    const side = preferredPassSide(corner, requireFixture(traffic.ahead), 'hard', 1)
    expect(side).toBe(-1)
    expect(readCornerTraffic(entry, true).inside).toBe(-1)
    expect(readCornerTraffic({ ...entry, turnSign: -1 }, true)).toEqual(corner)
    expect(choosePassingLane(rival, traffic, 'hard', side, true)).toBe(-24)
    const alongside = { ...human, id: 'second', pathIndex: 122, lane: -24 }
    const occupied = getTrafficState(rival, [human, alongside], 1000)
    expect(choosePassingLane(rival, occupied, 'hard', side, true)).toBe(24)
  })

  it.each([{ reversal: true }, { drifting: true }, { exitTraction: 0.3 }])('waits for traction unless avoiding a collision %j', risk => {
    const unstable = readCornerTraffic({ ...entry, ...risk }, false)
    const ahead = requireFixture(getTrafficState(rival, [human], 1000).ahead)
    expect(preferredPassSide(unstable, ahead, 'hard', 1)).toBeUndefined()
    expect(preferredPassSide(unstable, { ...ahead, timeToCollision: 0.1 }, 'hard', 1)).toBe(1)
  })

  it('protects the inside only before a closing driver is alongside', () => {
    const approaching = { ...human, pathIndex: 60, speed: 200 }
    const lane = (opponent: typeof approaching) =>
      defensiveLine(rival, getTrafficState(rival, [opponent], 1000), 'hard', corner.inside, 0)
    expect(lane(approaching)).toBeGreaterThan(0)
    expect(lane({ ...approaching, pathIndex: 117 })).toBe(0)
    expect(lane({ ...approaching, speed: 120 })).toBe(0)
    expect(lane({ ...approaching, player: false })).toBe(0)
    expect(lane({ ...approaching, pathIndex: 3 })).toBe(0)
  })
})
