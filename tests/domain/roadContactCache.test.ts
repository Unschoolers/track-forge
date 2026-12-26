import { expect, it, vi } from 'vitest'
import { createRace } from '@/domain/race/raceFactory'
import { cachedRaceRoadContact } from '@/domain/race/raceRoadContactCache'
import { PLAYER_ROUTE_WINDOW, raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { buildRoadSurfaceProfile } from '@/domain/track/roadSurface'
import { requireFixture } from '../fixtures/requireFixture'

function stage() {
  return buildRoadPath([
    { x: -600, y: 0, surface: 'street', curve: 'corner' },
    { x: 0, y: 0, surface: 'street', curve: 'corner', structure: 'overpass' },
    { x: 1800, y: 0, surface: 'street', curve: 'corner' },
    { x: 2400, y: 0, surface: 'street', curve: 'corner' },
  ], EMPTY_TERRAIN, Infinity, 'point-to-point')
}

it('reuses exact terrain samples without reusing road height or structure selection', () => {
  const path = stage()
  const heightAt = vi.fn(path.terrainSurface.heightAt)
  const materialAt = vi.fn(path.terrainSurface.materialAt)
  const surface = buildRoadSurfaceProfile(path, { ...path.terrainSurface, heightAt, materialAt })
  heightAt.mockClear()
  materialAt.mockClear()
  const position = { x: 400, y: 5 }
  for (const index of [100, 150, 250, 100]) {
    expect(surface.at(index, { ...position })).toEqual(path.roadSurface.at(index, position))
  }
  expect(heightAt).toHaveBeenCalledTimes(1)
  expect(materialAt).toHaveBeenCalledTimes(1)
  position.x++
  expect(surface.at(100, position)).toEqual(path.roadSurface.at(100, position))
  expect(heightAt).toHaveBeenCalledTimes(2)
  expect(surface.atSegmentEnd(100, position)).toEqual(path.roadSurface.atSegmentEnd(100, position))
})

it('reuses contact only for identical canonical inputs and bypasses support-sensitive queries', () => {
  const path = stage()
  const at = vi.fn(path.roadSurface.at)
  const race = createRace({ path: { ...path, roadSurface: { ...path.roadSurface, at } },
    routeKind: 'point-to-point', playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const player = requireFixture(race.vehicles[0])
  const index = 120
  const point = requireFixture(path.points[index])
  const vehicle = { ...player, x: point.x, y: point.y, pathIndex: index, z: path.roadSurface.at(index).height, grounded: true }
  at.mockClear()
  const context = raceVehicleContext(race, vehicle)
  const calls = at.mock.calls.length
  expect(calls).toBeGreaterThan(0)
  expect(raceVehicleContext(race, { ...vehicle, speed: vehicle.speed + 1 })).toEqual(context)
  expect(at).toHaveBeenCalledTimes(calls)
  for (const change of [{ x: vehicle.x + 1 }, { y: vehicle.y + 1 }, { z: vehicle.z - 10 },
    { pathIndex: index + 1 }, { grounded: false }, { player: false }]) {
    const changed = { ...vehicle, ...change }
    const before = at.mock.calls.length
    expect(raceVehicleContext(race, changed)).toEqual(getVehicleStepContext(path, changed, undefined, PLAYER_ROUTE_WINDOW))
    expect(at.mock.calls.length).toBeGreaterThan(before)
  }
  const beforeSupport = at.mock.calls.length
  const previousDeck = { ...context, onRoad: true, structureRunId: 'previous-deck' }
  expect(raceVehicleContext(race, vehicle, previousDeck)).toEqual(getVehicleStepContext(path, vehicle, previousDeck, PLAYER_ROUTE_WINDOW))
  expect(at.mock.calls.length).toBeGreaterThan(beforeSupport)
  const beforeTick = at.mock.calls.length
  expect(raceVehicleContext({ ...race, tick: race.tick + 1 }, vehicle)).toEqual(context)
  expect(raceVehicleContext(race, vehicle, { ...context, onRoad: false })).toEqual(context)
  expect(raceVehicleContext(race, vehicle, { ...context, structureRunId: null })).toEqual(context)
  expect(at.mock.calls.length).toBe(beforeTick)
  expect(raceVehicleContext({ ...race, path: { ...race.path } }, vehicle)).toEqual(context)
  expect(at.mock.calls.length).toBeGreaterThan(beforeTick)
})


it('bounds contact storage and separates different route search windows', () => {
  const path = stage()
  const at = vi.fn(path.roadSurface.at)
  const race = createRace({ path: { ...path, roadSurface: { ...path.roadSurface, at } },
    routeKind: 'point-to-point', playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const rival = { ...requireFixture(race.vehicles[0]), player: false }
  at.mockClear()
  const first = raceVehicleContext(race, rival)
  const beforeRadius = at.mock.calls.length
  const circuit = { ...race, routeKind: 'circuit' as const }
  expect(raceVehicleContext(circuit, rival)).toEqual(getVehicleStepContext(path, rival))
  expect(at.mock.calls.length).toBeGreaterThan(beforeRadius)
  for (let offset = 1; offset <= 8; offset++) {
    const moved = { ...rival, x: rival.x + offset }
    expect(raceVehicleContext(race, moved)).toEqual(getVehicleStepContext(path, moved, undefined, PLAYER_ROUTE_WINDOW))
  }
  const beforeEviction = at.mock.calls.length
  expect(raceVehicleContext(race, rival)).toEqual(first)
  expect(at.mock.calls.length).toBeGreaterThan(beforeEviction)
})

it('keeps signed-zero contact keys distinct', () => {
  const path = stage()
  const at = vi.fn(path.roadSurface.at)
  const race = createRace({ path: { ...path, roadSurface: { ...path.roadSurface, at } },
    routeKind: 'point-to-point', playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const vehicle = requireFixture(race.vehicles[0])
  const positiveZero = { ...vehicle, x: 0 }
  const negativeZero = { ...vehicle, x: -0 }
  at.mockClear()

  raceVehicleContext(race, positiveZero)
  const beforeNegativeZero = at.mock.calls.length
  raceVehicleContext(race, negativeZero)
  expect(at.mock.calls.length).toBeGreaterThan(beforeNegativeZero)
  const afterNegativeZero = at.mock.calls.length
  raceVehicleContext(race, negativeZero)
  expect(at.mock.calls.length).toBe(afterNegativeZero)

  cachedRaceRoadContact(race, vehicle, 0)
  const beforeNegativeRadius = at.mock.calls.length
  cachedRaceRoadContact(race, vehicle, -0)
  expect(at.mock.calls.length).toBeGreaterThan(beforeNegativeRadius)
  const afterNegativeRadius = at.mock.calls.length
  cachedRaceRoadContact(race, vehicle, -0)
  expect(at.mock.calls.length).toBe(afterNegativeRadius)
})
