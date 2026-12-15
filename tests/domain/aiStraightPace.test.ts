// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CAR_IDS, type DifficultyId, type SurfaceId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { stepVehicle } from '@/domain/race/vehiclePhysics'
import { raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import { createAiDriverState } from '@/domain/race/ai/aiState'
import { rivalCatchUp } from '@/domain/race/ai/catchUp'
import { stepRace } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import { PLAYER_TUNING_REVISION, resolvePlayerTuning } from '@/domain/race/playerTuning'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { requireFixture } from '../fixtures/requireFixture'

const fullThrottle = { steering: 0, throttle: 1, braking: false }
const random = { next: () => 0.5 }

function straightCircuit(surface: SurfaceId) {
  return buildRoadPath([
    { x: 0, y: 0, surface, curve: 'corner' },
    { x: 3_600, y: 0, surface, curve: 'corner' },
    { x: 3_600, y: 1_000, surface, curve: 'corner' },
    { x: 0, y: 1_000, surface, curve: 'corner' },
    { x: 0, y: 0, surface, curve: 'corner' },
  ], EMPTY_TERRAIN)
}

function onStraight(
  race: RaceState, vehicle: RaceVehicle, distance: number, lane: number, speed: number,
): RaceVehicle {
  const pathIndex = race.path.points.findIndex((point) => point.distance >= distance)
  const point = requireFixture(race.path.points[pathIndex])
  return {
    ...vehicle,
    car: requireFixture(race.vehicles[0]).car,
    x: point.x,
    y: point.y + lane,
    angle: race.reversed ? Math.PI : 0,
    speed,
    vx: race.reversed ? -speed : speed,
    lane,
    ai: vehicle.player ? null : createAiDriverState(lane),
    pathIndex,
    pathDistance: point.distance,
    currentSurface: point.surface,
  }
}

function run(race: RaceState, frames: number) {
  let current = race
  for (let frame = 0; frame < frames; frame += 1) {
    current = stepRace(current, fullThrottle, 1 / 60, random).state
  }
  return current.vehicles
}

describe('straight-line rival pace', () => {
  const configurations = [
    ['easy', 'street'],
    ['normal', 'street'],
    ['hard', 'street'],

    ['hard', 'dirt'],
  ] as const satisfies ReadonlyArray<readonly [DifficultyId, SurfaceId]>

  it.each(configurations)('matches the player in the same car on %s / %s',
    (difficulty, surface) => {
      const path = straightCircuit(surface)
      const race = createRace({ recoveryCheckpoints: [0.25, 0.5, 0.75], path, difficulty, playerCar: 'red', laps: 1 })
      const [player, rival] = race.vehicles
      const sideBySide: RaceState = {
        ...race, phase: 'running',
        vehicles: [
          onStraight(race, requireFixture(player), 650, -20, 0),
          onStraight(race, requireFixture(rival), 650, 20, 0),
        ],
      }
      for (const frames of [30, 360]) {
        const [driven, ai] = run(sideBySide, frames)
        expect(requireFixture(driven).speed).toBeGreaterThan(18)
        expect(requireFixture(ai).speed).toBeCloseTo(requireFixture(driven).speed, 3)
      }
    },
  )
})

describe('upgraded Green against a leading stock Green', () => {
  it.each([false, true])('cannot out-accelerate the upgraded player on asphalt (reverse=%s)', reversed => {
    const path = straightCircuit('street')
    const playerPhysics = resolvePlayerTuning('green', {
      revision: PLAYER_TUNING_REVISION,
      allocation: { speed: 10, acceleration: 10, handling: 2, braking: 2, offroad: 1 },
    })
    const race = createRace({ path, playerCar: 'green', playerPhysics, reversed,
      difficulty: 'hard', laps: 1, startRatio: reversed ? 3_100 / path.totalLength : 0,
      recoveryCheckpoints: [0.25, 0.5, 0.75] })
    const [player, rival] = race.vehicles
    const distance = (forward: number) => reversed ? 3_100 - forward : forward
    const leading: RaceState = {
      ...race, phase: 'running',
      vehicles: [
        onStraight(race, requireFixture(player), distance(650), -20, 160),
        onStraight(race, requireFixture(rival), distance(900), 20, 160),
      ],
    }
    expect(rivalCatchUp(leading, requireFixture(leading.vehicles[1]))).toBeUndefined()
    for (const frames of [60, 180]) {
      const [driven, ai] = run(leading, frames)
      expect(requireFixture(driven).speed).toBeGreaterThan(requireFixture(ai).speed)
    }
  })
})

describe('rival catch-up', () => {
  const path: RoadPath = straightCircuit('street')

  function arranged(reversed = false, otherDistance = 700, playerSpeed = 300): RaceState {
    const race = createRace({ recoveryCheckpoints: [0.25, 0.5, 0.75],
      path, reversed, difficulty: 'hard', playerCar: 'blue', laps: 2,
      startRatio: (reversed ? 2_260 : 1_040) / path.totalLength,
    })
    const [player, rival, other] = race.vehicles
    const distance = (forwardDistance: number) => reversed ? 3_300 - forwardDistance : forwardDistance
    return {
      ...race, phase: 'running',
      vehicles: [
        onStraight(race, requireFixture(player), distance(2_050), -20, playerSpeed),
        onStraight(race, requireFixture(rival), distance(850), 20, 300),
        onStraight(race, requireFixture(other), distance(otherDistance), 0, 300),
      ],
    }
  }

  it.each([false, true])('helps distant trailing rivals while respecting the engine-assist cap in reverse=%s',
    (reversed) => {
      const race = arranged(reversed)
      const assist = requireFixture(rivalCatchUp(race, requireFixture(race.vehicles[1])))
      expect(assist.multiplier).toBeGreaterThan(1)
      expect(assist.multiplier).toBeLessThanOrEqual(1.5)
      const [player, rival] = run(race, 90)
      expect(requireFixture(rival).speed).toBeGreaterThan(requireFixture(player).speed)
    },
  )

  it('boosts each trailing rival independently of the other rivals', () => {
    const farBehind = arranged()
    const withOtherCloser = arranged(false, 1_900)
    const withOtherAhead = arranged(false, 2_400)
    const priorFinisher = {
      ...farBehind,
      vehicles: farBehind.vehicles.map((vehicle) =>
        vehicle.id === 'ai-2' ? { ...vehicle, finishedAt: 0 } : vehicle),
    }
    const assisted = rivalCatchUp(farBehind, requireFixture(farBehind.vehicles[1]))
    expect(assisted?.multiplier).toBeGreaterThan(1)
    // An opponent no longer cancels or changes another opponent's boost.
    for (const race of [withOtherCloser, withOtherAhead, priorFinisher]) {
      expect(rivalCatchUp(race, requireFixture(race.vehicles[1]))).toEqual(assisted)
    }
    const almostCaught = {
      ...farBehind,
      vehicles: farBehind.vehicles.map((vehicle) =>
        vehicle.id === 'ai-1' ? onStraight(farBehind, vehicle, 1_850, 20, 300) : vehicle),
    }
    expect(rivalCatchUp(almostCaught, requireFixture(almostCaught.vehicles[1]))).toBeUndefined()
  })
})

describe('physical catch-up ceiling', () => {
  it.each(CAR_IDS)('removes retained %s overspeed as the allowed bonus drops', car => {
    const path = straightCircuit('street')
    const race = createRace({ path, playerCar: car, difficulty: 'hard', laps: 2 })
    const stock = CAR_SPECS[car].max
    const rival = onStraight(race, requireFixture(race.vehicles[1]), 1_000, 0, stock * 1.5)
    const context = raceVehicleContext(race, rival)
    expect(context.onRoad).toBe(true)
    let vehicle = rival
    for (const multiplier of [1.5, 1.375, 1.25, 1.125, 1]) {
      const speedAssist = multiplier === 1 ? undefined : {
        multiplier, accelerationMultiplier: multiplier, ceiling: Number.POSITIVE_INFINITY,
      }
      vehicle = stepVehicle(vehicle, fullThrottle, context, 1 / 60, { speedAssist })
      expect(vehicle.speed).toBeLessThanOrEqual(stock * multiplier + 0.001)
    }
  })

  it.each(CAR_IDS)('removes overspeed from a leading %s at the next race tick', car => {
    const path = straightCircuit('street')
    const race = createRace({ path, playerCar: car, difficulty: 'hard', laps: 2 })
    const stock = CAR_SPECS[car].max
    const player = onStraight(race, requireFixture(race.vehicles[0]), 650, -20, stock)
    const rival = onStraight(race, requireFixture(race.vehicles[1]), 900, 20, stock * 1.5)
    const leading = { ...race, phase: 'running' as const, vehicles: [player, rival] }
    expect(rivalCatchUp(leading, rival)).toBeUndefined()
    const moved = requireFixture(run(leading, 1)[1])
    expect(moved.speed).toBeLessThanOrEqual(stock + 1)
  })
})
