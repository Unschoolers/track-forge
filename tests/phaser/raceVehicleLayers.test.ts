import { expect, it, vi } from 'vitest'
import { createRace } from '@/domain/race/raceFactory'
import { isVehicleAboveStructures } from '@/domain/race/trackContext'
import { buildOfficialCupTracks } from '@/domain/track/officialCupTracks'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { RaceVehicleLayers } from '@/phaser/rendering/raceVehicleLayers'

it('matches canonical vehicle depth as the race switches between built-in environments and an open stage', () => {
  const { circuits, rallyFinale } = buildOfficialCupTracks()
  const layers = new RaceVehicleLayers()
  for (const track of [...circuits.map(entry => entry.track), rallyFinale]) {
    const { path } = buildTrackGeometry(track)
    const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1, routeKind: track.routeKind ?? 'circuit' })
    const step = Math.max(1, Math.floor(path.points.length / 24))
    for (let index = 0; index < path.points.length; index += step) {
      const point = path.points[index]
      if (!point) throw new Error('Missing path sample')
      const vehicles = race.vehicles.map((car, slot) => {
        const position = { x: point.x, y: point.y + (slot === 1 ? 160 : 0) }
        const road = path.roadSurface.at(index, position)
        const z = slot === 0 ? road.height : road.terrainHeight + (slot === 2 ? 11 : 0)
        return { ...car, ...position, pathIndex: index, z, grounded: slot !== 2,
          structureRunId: slot === 0 ? road.structureRunId : null }
      })
      layers.update({ path, vehicles })
      const order = [...vehicles.slice(1), ...vehicles.slice(0, 1)]
      const upper = order.filter(car => isVehicleAboveStructures(car, path))
      expect(layers.upper).toEqual(upper)
      expect(layers.lower).toEqual(order.filter(car => !upper.includes(car)))
      expect(layers.visible).toEqual(vehicles)
      expect(layers.playerLayer).toBe(upper.some(car => car.player) ? layers.upper : layers.lower)
    }
  }
})

it('skips road contact for cars on bare terrain, including the off-road player', () => {
  const { path } = buildTrackGeometry(buildOfficialCupTracks().rallyFinale)
  const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1, routeKind: 'point-to-point' })
  const vehicles = race.vehicles.map(car => {
    const position = { x: car.x, y: car.y + (car.player ? 300 : 0) }
    return { ...car, ...position, z: path.terrainSurface.heightAt(position) }
  })
  const at = vi.fn(path.roadSurface.at)
  const layers = new RaceVehicleLayers()
  layers.update({ path: { ...path, roadSurface: { ...path.roadSurface, at } }, vehicles })
  expect(layers.lower).toHaveLength(vehicles.length)
  expect(at).not.toHaveBeenCalled()
})
