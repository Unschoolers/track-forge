import { expect, it } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createRace } from '@/domain/race/raceFactory'
import { enableVehicleLights, RaceLightFrame } from '@/phaser/rendering/raceLightFrame'
import { RaceVehicleLayers } from '@/phaser/rendering/raceVehicleLayers'
import { transformVehicleLights, vehicleScaleOnPath } from '@/phaser/rendering/vehicleRenderer'

const geometry = buildTrackGeometry({
  routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
  points: [{ x: -300, y: 0, surface: 'street' }, { x: 300, y: 0, surface: 'street' }],
})
const race = createRace({ path: geometry.path, playerCar: 'blue', difficulty: 'normal', laps: 1 })

it('keeps Hide & Ride dark without changing ordinary racing or Hot Potato', () => {
  expect(enableVehicleLights(true, 'hide')).toBe(false)
  expect(enableVehicleLights(true, 'potato')).toBe(true)
  expect(enableVehicleLights(true, undefined)).toBe(true)
  for (const mode of [undefined, 'hide', 'potato'] as const) expect(enableVehicleLights(false, mode)).toBe(false)
})

it('refreshes borrowed lamp positions, brake state and occlusion as the visible grid changes', () => {
  const layers = new RaceVehicleLayers()
  const frame = new RaceLightFrame()
  layers.update(race)
  frame.update(race.path, layers, undefined, true)
  const first = frame.lights[0]
  const independent = layers.visible.map(v => transformVehicleLights(v.car, v, v.braking, vehicleScaleOnPath(v, race.path)))
  expect(frame.lights).toEqual(independent)
  expect(frame.blockers).toHaveLength(3)
  const player = layers.player
  if (!player) throw new Error('Expected a player')
  const moved = { ...player, x: player.x + 40, angle: 1.2, braking: true }
  layers.update({ path: race.path, vehicles: [moved] })
  frame.update(race.path, layers, undefined, true)
  expect(frame.lights[0]).toBe(first)
  expect(frame.lights).toEqual([transformVehicleLights(moved.car, moved, true, vehicleScaleOnPath(moved, race.path))])
  expect(frame.blockers).toEqual([])
  layers.update(race)
  frame.update(race.path, layers, undefined, false)
  expect(frame.blockers).toEqual([])
  expect(frame.lights).toEqual(independent)
})
