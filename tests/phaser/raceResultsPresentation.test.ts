import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { asTrackId } from '@/domain/model'
import { createEditorState } from '@/domain/editor/editorState'
import { createRace } from '@/domain/race/raceFactory'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { DEFAULT_PREFERENCES } from '@/infrastructure/storage/preferencesRepository'
import { createUiRuntime } from '../ui/uiRuntime'

vi.mock('phaser', () => ({ default: { Scene: class {} } }))
import { RaceScene } from '@/phaser/scenes/RaceScene'

it('keeps advancing a finished results session while suppressing and restoring its camera presentation', () => {
  let overlay: 'results' | 'none' = 'results'
  const { geometry, raceSession, raceControls } = createUiRuntime()
  const track = createStarterTrack(asTrackId('results-presentation'), 1)
  const race = createRace({ path: geometry.get(track).path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const initial = raceSession.snapshot()
  const advance = vi.spyOn(raceSession, 'advance')
  vi.spyOn(raceSession, 'snapshot').mockReturnValue({ ...initial, track, runId: 4,
    state: { ...race, phase: 'finished', paused: false },
    setup: { car: 'blue', difficulty: 'normal', mode: 'normal', laps: 1 } })
  const camera = { visible: true, setVisible: vi.fn((visible: boolean) => { camera.visible = visible }) }
  const renderCameraAndGround = vi.fn(() => 0)
  const renderRaceEffects = vi.fn()
  const renderVehicleLayers = vi.fn(() => [])
  const renderNightVehicleLights = vi.fn(() => [])
  const updateWeather = vi.fn()
  const controller = {
    snapshot: (): AppSnapshot => ({ mode: 'race', paused: true, overlay: { type: overlay },
      currentTrack: track, tracks: [track], editor: createEditorState(track.points, track.trees),
      editorUi: { tool: 'draw', surface: 'street', structure: 'overpass', terrainBrush: { mode: 'raise', radius: 48 },
        grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null },
      preferences: DEFAULT_PREFERENCES, scoresByTrack: {}, notice: null }),
    dispatch: vi.fn(), subscribe: vi.fn(() => () => undefined),
  }
  const scene = new RaceScene(controller, raceSession, raceControls, { geometry })
  Object.assign(scene, {
    vehicleGraphics: {},
    vehicleShadows: {},
    upperVehicleGraphics: {},
    effectGraphics: {},
    lowerRaceEffects: {},
    upperRaceEffects: {},
    snapshot: controller.snapshot(),
    game: { loop: { rawDelta: 16 } },
    cameras: { main: camera },
    renderCameraAndGround,
    renderRaceEffects,
    renderVehicleLayers,
    renderNightVehicleLights,
    updateWeather,
  })

  scene.update(0, 16)
  scene.update(16, 16)

  expect(advance).toHaveBeenCalledTimes(2)
  expect(camera.setVisible).toHaveBeenCalledTimes(1)
  expect(camera.setVisible).toHaveBeenLastCalledWith(false)
  expect(renderCameraAndGround).not.toHaveBeenCalled()
  expect(renderRaceEffects).not.toHaveBeenCalled()
  expect(renderVehicleLayers).not.toHaveBeenCalled()
  expect(renderNightVehicleLights).not.toHaveBeenCalled()
  expect(updateWeather).not.toHaveBeenCalled()

  overlay = 'none'
  scene.update(32, 16)

  expect(advance).toHaveBeenCalledTimes(3)
  expect(camera.setVisible).toHaveBeenLastCalledWith(true)
  expect(renderCameraAndGround).toHaveBeenCalledTimes(1)
  expect(renderRaceEffects).toHaveBeenCalledTimes(1)
  expect(renderVehicleLayers).toHaveBeenCalledTimes(1)
  expect(renderNightVehicleLights).toHaveBeenCalledTimes(1)
  expect(updateWeather).toHaveBeenCalledTimes(1)
})
