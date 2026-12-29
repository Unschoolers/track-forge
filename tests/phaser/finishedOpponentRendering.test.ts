import { expect, it, vi } from 'vitest'
import { CAR_IDS, asTrackId } from '@/domain/model'
import { vehiclePaintColor } from '@/presentation/vehicleArtwork'
import { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState } from '@/domain/race/raceState'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import {
  projectVehicleShadow,
  projectVehicleContactShadow,
  transformVehicleLights,
  vehicleScaleOnPath,
} from '@/phaser/rendering/vehicleRenderer'
import { RecordingVehicleShadows } from '../fixtures/recordingVehicleShadows'
import { drawVehicleFixtures } from '@/phaser/rendering/vehicleLightRenderer'
import type { VehicleLightTransform } from '@/phaser/rendering/vehicleRenderer'
import type { WorldBounds } from '@/presentation/environments/groundTexture'

vi.mock('phaser', () => ({ default: { Scene: class {}, WEBGL: 2 } }))
import { RaceScene } from '@/phaser/scenes/RaceScene'

// Only a main body paint pass represents a car; toppers also use scaling transforms.
const BODY_PAINT_COLORS = new Set(CAR_IDS.map(car => vehiclePaintColor(car, 'body')))

// The real scene and renderers draw into this recording graphics surface.
class RecordingGraphics {
  positions: { x: number; y: number }[] = []
  lightOrigins: { x: number; y: number }[] = []
  lightCircles: { x: number; y: number; radius: number }[] = []
  private translated = { x: 0, y: 0 }

  clear() {
    this.positions = []
    this.lightOrigins = []
    this.lightCircles = []
  }
  translateCanvas(x: number, y: number) {
    this.translated = { x, y }
  }
  fillTriangle(x: number, y: number) {
    this.lightOrigins.push({ x, y })
  }
  fillCircle(x: number, y: number, radius: number) {
    this.lightCircles.push({ x, y, radius })
  }
  save() {}
  restore() {}
  rotateCanvas() {}
  // A cosmetic topper transform must not count as another vehicle silhouette.
  scaleCanvas() {}
  fillStyle(color: number) {
    if (BODY_PAINT_COLORS.has(color)) this.positions.push({ ...this.translated })
  }
  beginPath() {}
  moveTo() {}
  lineTo() {}
  closePath() {}
  fillPath() {}
  fillRect() {}
  lineStyle() {}
  strokePath() {}
}

function createRenderingScenario(renderFrameSeconds?: () => number | undefined) {
  const track = createStarterTrack(asTrackId('finished-rendering'), 1)
  const path = buildRoadPath(track.points, track.terrain)
  const race = createRace({
    path,
    playerCar: 'blue',
    difficulty: 'normal',
    laps: 3,
  })
  let state: RaceState = {
    ...race,
    phase: 'running',
    vehicles: race.vehicles.map((vehicle, index) => ({
      ...vehicle,
      x: 100 + index * 100,
      y: 100,
      z: index >= 2 ? 48 : 0,
      angle: 0,
    })),
  }
  let lighting: 'day' | 'night' = 'day'
  let graphicsQuality: 'low' | 'medium' = 'medium'
  const vehicleGraphics = new RecordingGraphics()
  const upperVehicleGraphics = new RecordingGraphics()
  const vehicleShadows = new RecordingVehicleShadows()
  const nightLightGraphics = new RecordingGraphics()
  const beamRenderer = { render: vi.fn() }
  const raceWeather = { render: vi.fn() }
  const scene = {
    renderFrameSeconds,
    raceWeather,
    cameras: { main: { visible: true } },
    renderPixelRatio: () => 1,
    renderGroundPresentation() {},
    vehicleGraphics,
    upperVehicleGraphics,
    vehicleShadows,
    vehicleLights: {
      render(lights: readonly VehicleLightTransform[]) {
        nightLightGraphics.clear()
        drawVehicleFixtures(lights, (x, y, style) => nightLightGraphics.fillCircle(x, y, style.radius))
      },
    },
    nightBeamRenderer: beamRenderer,
    effectGraphics: new RecordingGraphics(),
    raceEffectLayers: [{}, { raised: true }],
    lowerRaceEffects: new RecordingGraphics(),
    upperRaceEffects: new RecordingGraphics(),
    snapshot: { preferences: { graphicsQuality } },
    controller: { snapshot: () => ({ preferences: { lighting, graphicsQuality } }) },
    raceSession: { advance() {}, snapshot: () => ({ state, setup: { lighting } }) },
    controls: {
      consumeBoostRequest: () => false,
      snapshot: () => ({ steering: 0, throttle: 1, braking: false }),
    },
    game: { loop: { rawDelta: 16 }, renderer: { type: 2 } },
    scale: { width: 800, height: 600 },
    lamps: [],
  }
  Object.setPrototypeOf(scene, RaceScene.prototype)
  return {
    path,
    vehicleGraphics,
    upperVehicleGraphics,
    vehicleShadows,
    nightLightGraphics,
    beamRenderer,
    raceWeather,
    state: () => state,
    draw: () => RaceScene.prototype.update.call(scene as never, 0, 16),
    setViewport: (viewport: WorldBounds) => Object.assign(scene, { effectViewport: viewport }),
    setNight: () => {
      lighting = 'night'
    },
    setLowQuality: () => {
      graphicsQuality = 'low'
    },
    finishOpponents: () => {
      state = {
        ...state,
        vehicles: state.vehicles.map((vehicle, index) =>
          index === 1 || index === 3 ? { ...vehicle, finishedAt: 0 } : vehicle,
        ),
      }
    },
    finishPlayer: () => {
      state = {
        ...state,
        phase: 'finished',
        vehicles: state.vehicles.map((vehicle) =>
          vehicle.player ? { ...vehicle, finishedAt: 23 } : vehicle,
        ),
      }
    },
  }
}

it('removes finished opponent bodies from both height layers while retaining the player', () => {
  const scene = createRenderingScenario()
  scene.draw()
  expect(scene.vehicleGraphics.positions).toEqual([
    { x: 200, y: 100 },
    { x: 100, y: 100 },
  ])
  expect(scene.upperVehicleGraphics.positions).toEqual([
    { x: 300, y: 100 },
    { x: 400, y: 100 },
  ])
  scene.finishOpponents()
  scene.draw()
  expect(scene.vehicleGraphics.positions).toEqual([{ x: 100, y: 100 }])
  expect(scene.upperVehicleGraphics.positions).toEqual([{ x: 300, y: 100 }])
  expect(scene.state().vehicles).toHaveLength(4)

  scene.finishPlayer()
  scene.draw()
  expect(scene.vehicleGraphics.positions).toEqual([{ x: 100, y: 100 }])
})

it('refreshes both decks and night lighting together after a skipped frame', () => {
  const renderFrameSeconds = vi.fn<() => number | undefined>()
    .mockReturnValueOnce(0.016).mockReturnValueOnce(undefined).mockReturnValueOnce(0.032)
  const scene = createRenderingScenario(renderFrameSeconds)
  scene.setNight()
  scene.draw()
  scene.finishOpponents()
  scene.draw()
  expect(scene.beamRenderer.render).toHaveBeenCalledTimes(1)
  expect(scene.vehicleGraphics.positions).toHaveLength(2)
  expect(scene.upperVehicleGraphics.positions).toHaveLength(2)

  scene.draw()
  expect(scene.vehicleGraphics.positions).toEqual([{ x: 100, y: 100 }])
  expect(scene.upperVehicleGraphics.positions).toEqual([{ x: 300, y: 100 }])
  expect(scene.beamRenderer.render).toHaveBeenLastCalledWith(expect.any(Array), 0, [])
  expect(scene.nightLightGraphics.lightCircles).toHaveLength(8)
  expect(scene.raceWeather.render.mock.calls.map(call => call[3].deltaSeconds)).toEqual([0.016, 0.032])
})

it('clears shadows of finished opponents while retaining active shadows', () => {
  const scene = createRenderingScenario()
  scene.draw()
  expect(scene.vehicleShadows.calls).toHaveLength(8)

  scene.finishOpponents()
  scene.draw()
  const vehicles = scene.state().vehicles
  const player = vehicles[0]
  const active = vehicles[2]
  if (!player || !active) throw new Error('Missing race fixtures')
  expect(scene.vehicleShadows.calls).toEqual([
    { shadow: projectVehicleShadow(player, scene.path.terrainSurface, false), raised: false },
    { shadow: projectVehicleContactShadow(player), raised: false },
    { shadow: projectVehicleShadow(active, scene.path.terrainSurface, false), raised: false },
    { shadow: projectVehicleContactShadow(active), raised: false },
  ])
})

it('removes finished rivals from both the beam pass and fixture pass', () => {
  const scene = createRenderingScenario()
  scene.setNight()
  scene.draw()
  const blocker = scene.state().vehicles[1]
  if (!blocker) throw new Error('Missing opponent fixture')
  const bounds = vehicleBitmapBounds(blocker.car)
  const scale = vehicleScaleOnPath(blocker, scene.path)
  expect(scene.beamRenderer.render).toHaveBeenLastCalledWith(
    scene.state().vehicles.map((v) => transformVehicleLights(v.car, v, v.braking, vehicleScaleOnPath(v, scene.path))),
    0,
    [{ x: blocker.x + (bounds.x + bounds.width / 2) * scale.x, y: blocker.y, angle: 0,
      halfLength: bounds.width * scale.x / 2, halfWidth: bounds.height * scale.y / 2 }],
  )
  expect(scene.nightLightGraphics.lightCircles).toHaveLength(16)

  scene.finishOpponents()
  scene.draw()
  const vehicles = scene.state().vehicles
  const player = vehicles[0]
  const active = vehicles[2]
  if (!player || !active) throw new Error('Missing race fixtures')
  const expectedLights = [player, active].map((v) =>
    transformVehicleLights(v.car, v, v.braking, vehicleScaleOnPath(v, scene.path)),
  )
  const expectedFixtures = expectedLights.flatMap((lights) => [
    ...lights.headlights.map((light) => ({ ...light, radius: 3.2 })),
    ...lights.taillights.map((light) => ({
      ...light,
      radius: lights.braking ? 9 : 5,
    })),
  ])
  expect(scene.beamRenderer.render).toHaveBeenLastCalledWith(expectedLights, 0, [])
  expect(scene.nightLightGraphics.lightOrigins).toEqual([])
  expect(scene.nightLightGraphics.lightCircles).toEqual(expectedFixtures)

  // The player's car remains drawn on the medal screen after finishing.
  scene.finishPlayer()
  scene.draw()
  expect(scene.beamRenderer.render).toHaveBeenLastCalledWith(expectedLights, 0, [])
  expect(scene.nightLightGraphics.lightCircles).toEqual(expectedFixtures)
})

it('keeps the lightweight beam path on Low quality', () => {
  const scene = createRenderingScenario()
  scene.setNight()
  scene.setLowQuality()
  scene.draw()
  expect(scene.beamRenderer.render).toHaveBeenLastCalledWith(
    scene.state().vehicles.map(v => transformVehicleLights(v.car, v, v.braking, vehicleScaleOnPath(v, scene.path))),
    0, [],
  )
  expect(scene.nightLightGraphics.lightCircles).toHaveLength(16)
})

it('culls only the stock bodies outside the camera, not their beams, fixtures or blockers', () => {
  const scene = createRenderingScenario()
  scene.setNight()
  scene.draw()
  const originalLighting = scene.beamRenderer.render.mock.lastCall
  const originalFixtures = scene.nightLightGraphics.lightCircles
  scene.setViewport({ left: 0, top: 0, right: 130, bottom: 140 })
  scene.draw()
  expect(scene.vehicleGraphics.positions).toEqual([{ x: 100, y: 100 }])
  expect(scene.upperVehicleGraphics.positions).toEqual([])
  expect(scene.beamRenderer.render.mock.lastCall).toEqual(originalLighting)
  expect(scene.nightLightGraphics.lightCircles).toEqual(originalFixtures)
  expect(scene.state().vehicles).toHaveLength(4)
  scene.setViewport({ left: 70, top: 50, right: 450, bottom: 160 })
  scene.draw()
  expect(scene.vehicleGraphics.positions).toEqual([{ x: 200, y: 100 }, { x: 100, y: 100 }])
  expect(scene.upperVehicleGraphics.positions).toEqual([{ x: 300, y: 100 }, { x: 400, y: 100 }])
})
