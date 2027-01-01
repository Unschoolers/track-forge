import { describe, expect, it } from 'vitest'
import type { CarId, TrackPoint } from '@/domain/model'
import { chooseSplitArm } from '@/domain/race/ai/splitChoice'
import { createRace } from '@/domain/race/raceFactory'
import { splitRoutes, splitSample, type SplitArm } from '@/domain/race/splitRouteGeometry'
import { stepRace } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'
import { buildRoadPath, nearestPathPoint } from '@/domain/track/pathBuilder'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { requireFixture } from '../fixtures/requireFixture'

const road = (x: number, y: number): TrackPoint => ({ x, y, surface: 'street' })
const build = (points: TrackPoint[]) => buildRoadPath(points, EMPTY_TERRAIN, undefined, 'point-to-point')

function bypass(height: number) {
  const trunk = build([road(0, 0), road(400, 0), road(730, height), road(1100, height),
    road(1430, height), road(1760, 0), road(2160, 0), road(2760, 0)])
  const entryIndex = requireFixture(nearestPathPoint(trunk, road(400, 0))).index
  const exitIndex = requireFixture(nearestPathPoint(trunk, road(1760, 0))).index
  const path = build([{ ...requireFixture(trunk.points[entryIndex]), surface: 'dirt' },
    { ...road(700, 0), surface: 'dirt' }, { ...road(1430, 0), surface: 'dirt' }, requireFixture(trunk.points[exitIndex])])
  const course = { ...trunk, splits: [{ id: 'bypass', entryIndex, exitIndex, path }] }
  const race = createRace({ path: course, routeKind: 'point-to-point', playerCar: 'red', difficulty: 'hard', laps: 1, recoveryCheckpoints: [0.93] })
  const route = requireFixture(splitRoutes(course).get('bypass'))
  return { race, route, rival: { ...requireFixture(race.vehicles[1]), pathIndex: entryIndex - 10, speed: 160 } }
}

function finish(race: RaceState, car: CarId, arm?: SplitArm) {
  const rival = { ...requireFixture(race.vehicles[1]), car }
  let state: RaceState = { ...race, phase: 'running', vehicles: [rival] }
  const visited = new Set<SplitArm>()
  const rng = { next: () => 0.9 }
  for (let tick = 0; tick < 1200; tick++) {
    const vehicle = requireFixture(state.vehicles[0])
    if (vehicle.finishedAt !== null) {
      expect(visited.size).toBe(1)
      if (arm) expect(visited.has(arm)).toBe(true)
      return { time: vehicle.finishedAt, arm: [...visited][0] }
    }
    if (vehicle.splitArm) visited.add(vehicle.splitArm.arm)
    const fork = splitSample(race.path, race.reversed, vehicle.pathIndex)?.nextFork
    if (arm && fork && !vehicle.splitPlan && !vehicle.splitArm) {
      state = { ...state, vehicles: [{ ...vehicle, splitPlan: { splitId: fork.route.split.id, arm } }] }
    }
    const result = stepRace(state, { throttle: 0, steering: 0, braking: false }, 1 / 60, rng)
    if (result.events.some(event => event.type === 'vehicle-recovered')) throw new Error('Unexpected recovery')
    state = result.state
  }
  throw new Error('Unfinished bypass')
}

describe('rival fork decisions', () => {
  it.each(['red', 'yellow', 'blue', 'green'] as const)('picks the faster measured road for %s regardless of draw', car => {
    const { race, route, rival } = bypass(250)
    const paved = finish(race, car, 'original')
    const dirt = finish(race, car, 'alternate')
    const faster = paved.time < dirt.time ? 'original' : 'alternate'
    expect(faster).toBe(car === 'yellow' ? 'alternate' : 'original')
    for (const draw of [0.1, 0.9]) expect(chooseSplitArm(race, { ...rival, car }, route, draw)).toBe(faster)
    expect(finish(race, car).arm).toBe(faster)
  })

  it.each([false, true])('breaks close calls with the seed, then avoids slower traffic ahead (reverse=%s)', reversed => {
    const { race, route, rival } = bypass(130)
    const pathIndex = reversed ? route.split.exitIndex + 10 : rival.pathIndex
    const car = { ...rival, car: 'yellow' as const, pathIndex }
    const empty = { ...race, reversed, vehicles: [car] }
    expect(chooseSplitArm(empty, car, route, 0.1)).toBe('alternate')
    expect(chooseSplitArm(empty, car, route, 0.9)).toBe('original')
    const slower = { ...car, id: 'other', speed: 20, pathIndex: pathIndex + (reversed ? -2 : 2),
      splitPlan: { splitId: route.split.id, arm: 'original' as const } }
    expect(chooseSplitArm({ ...empty, vehicles: [car, slower] }, car, route, 0.9)).toBe('alternate')
    for (const ignored of [{ finishedAt: 2 }, { speed: 220 }, { pathIndex: pathIndex + (reversed ? 2 : -2) },
      { splitPlan: { ...slower.splitPlan, splitId: 'later' } }]) {
      expect(chooseSplitArm({ ...empty, vehicles: [car, { ...slower, ...ignored }] }, car, route, 0.9)).toBe('original')
    }
  })
})
