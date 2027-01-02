import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import type { RaceMode } from '@/application/race/raceSessionTypes'
import { asTrackId } from '@/domain/model'
import { starterLevel } from '@/domain/playground/levels'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { BrowserCupRepository } from '@/infrastructure/storage/cupRepository'
import { expectRaceTuning, garageBuilds, raceTuning } from '../fixtures/garageTuningContract'
import { memoryStorage } from '../fixtures/scenarioMemoryStorage'
import { createScenarioRace } from '../fixtures/scenarioRaceSession'
import { createUiPreferences } from '../fixtures/visualAppSnapshot'

// Nearby has its own two-player launch in appController.test.ts.
type SoloMode = Exclude<RaceMode, 'nearby'>
const solo = {
  normal: { mode: 'normal', tuning: 'saved' },
  ghost: { mode: 'ghost', tuning: 'saved' },
  'time-trial': { mode: 'time-trial', tuning: 'saved' },
  'boost-practice': { mode: 'boost-practice', tuning: 'stock' },
} satisfies { [M in SoloMode]: { mode: M; tuning: 'saved' | 'stock' } }

function launchFixture(raceMode: SoloMode) {
  const track = raceMode === 'time-trial' ? starterLevel('time-bomb', 'grass').track
    : createStarterTrack(asTrackId('garage-test'), 1)
  const preferences = createUiPreferences({ car: 'green', raceMode })
  const scoreStore = { forTrack: () => [], record: () => true, removeTrack: () => true }
  const pose = { x: 0, y: 0, z: 0, angle: 0, structureRunId: null }
  const geometry = new TrackGeometryService()
  const race = createScenarioRace(scoreStore, { geometry,
    ghostStore: { load: () => ({ car: 'green', time: 60, frames: [{ ...pose, t: 0 }, { ...pose, t: 60 }] }), record: () => true },
  })
  const save = vi.fn(() => true)
  const app = new AppController({ geometry, raceSession: race, scoreStore, cupStore: new BrowserCupRepository(memoryStorage()),
    trackStore: { list: () => [track], find: id => id === track.id ? track : undefined, save: () => true, remove: () => true },
    preferencesStore: { load: () => preferences, save },
  })
  onTestFinished(() => app.destroy())
  return { app, race, track, save }
}

function saveGarage(app: AppController, returnTo: 'home' | 'race-setup') {
  app.dispatch({ type: 'open-garage', returnTo })
  expect(app.snapshot().overlay).toMatchObject({ type: 'garage', returnTo })
  app.dispatch({ type: 'save-player-builds', car: 'green', builds: garageBuilds })
  app.dispatch({ type: 'close-overlay' })
  expect(app.snapshot().preferences.playerBuilds).toEqual(garageBuilds)
}

describe('Garage tuning from selection to simulation', () => {
  it.each(Object.values(solo))('$mode uses $tuning performance at start and retry', ({ mode, tuning }) => {
    const { app, race, track, save } = launchFixture(mode)
    app.dispatch({ type: 'open-track-library', purpose: 'race' })
    app.dispatch({ type: 'select-track-for-race', id: track.id })
    saveGarage(app, 'race-setup')
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ playerBuilds: garageBuilds }))
    app.dispatch({ type: 'start-race' })
    const expected = tuning === 'saved' ? raceTuning(garageBuilds.green) : undefined
    const before = race.snapshot()
    expect(before.setup?.mode).toBe(mode)
    expectRaceTuning(before, 'green', expected)
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'restart-race' })
    expect(race.snapshot().runId).not.toBe(before.runId)
    expectRaceTuning(race.snapshot(), 'green', expected)
  })

  it.each(['classic', 'curated', 'custom'] as const)('%s Cup stays stock with a modified Garage build', view => {
    const { app, race } = launchFixture('normal')
    saveGarage(app, 'home')
    app.dispatch({ type: 'open-cup' })
    app.dispatch({ type: 'cup-navigate', view })
    app.dispatch({ type: 'start-cup' })
    expect(app.snapshot().cup).toBeDefined()
    expectRaceTuning(race.snapshot(), 'green', undefined)
    expect(app.snapshot().preferences.playerBuilds).toEqual(garageBuilds)
  })
})
