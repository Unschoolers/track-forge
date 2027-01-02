import { expectRaceTuning } from '../fixtures/garageTuningContract'
import { expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import type { Preferences } from '@/application/ports/storage'
import type { GhostRun } from '@/application/race/ghostReplay'
import { RaceSession } from '@/application/race/raceSession'
import { asTrackId, type Track } from '@/domain/model'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { requireFixture } from '../fixtures/requireFixture'

const track: Track = {
  ...createStarterTrack(asTrackId('sector-practice'), 1), routeKind: 'point-to-point',
  points: Array.from({ length: 13 }, (_, index) => ({ x: index * 100, y: 0, surface: 'street' })),
  trees: [], recoveryCheckpoints: [.25, .5, .75],
}
const ghost: GhostRun = {
  car: 'blue', time: 60, splits: [15, 30, 45, 60],
  frames: [{ t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
    { t: 60, x: 1200, y: 0, z: 0, angle: 0, structureRunId: null }],
}
const input = { steering: 0, throttle: 1, braking: false }

function setup(reference: GhostRun | null = ghost) {
  const preferences: Preferences = {
    car: 'blue', difficulty: 'normal', raceMode: reference ? 'ghost' : 'time-trial',
    playerBuilds: { ...DEFAULT_PLAYER_BUILDS, blue: { ...DEFAULT_PLAYER_BUILDS.blue, braking: 4, handling: 6 } },
    audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
  }
  const geometry = new TrackGeometryService()
  const scoreStore = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghostStore = { load: vi.fn(() => reference), record: vi.fn(() => true) }
  const lastRaceStore = { load: () => null, save: vi.fn(() => true) }
  const preferencesStore = { load: () => preferences, save: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const session = new RaceSession({ geometry, scoreStore, ghostStore, drivingTicks, flushDrivingTime,
    random: { next: () => .5 },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() } })
  const app = new AppController({ raceSession: session, geometry, scoreStore, lastRaceStore, preferencesStore,
    trackStore: { list: () => [track], find: id => id === track.id ? track : undefined,
      save: vi.fn(() => true), remove: vi.fn(() => true) } })
  onTestFinished(() => app.destroy())
  app.dispatch({ type: 'select-track-for-race', id: track.id })
  app.dispatch({ type: 'set-race-lighting', lighting: 'night' })
  app.dispatch({ type: 'set-race-weather', weather: 'snowstorm' })
  app.dispatch({ type: 'start-race', ghostOpponent: 'personal' })
  expect(app.snapshot()).toMatchObject({ mode: 'race', overlay: { type: 'none' } })
  return { app, session, writes: [scoreStore.record, ghostStore.record, lastRaceStore.save, preferencesStore.save,
    drivingTicks, flushDrivingTime] }
}

function driveToFinish(session: RaceSession) {
  for (let tick = 0; tick < 30 * 60 && !session.snapshot().result; tick++) session.advance(1 / 60, input)
  const result = requireFixture(session.snapshot().result)
  expect(result.outcome).toBe('finished')
  return result
}

function playerX(session: RaceSession): number {
  return requireFixture(session.snapshot().state?.vehicles.find(vehicle => vehicle.player)).x
}

it('starts at the preceding checkpoint and isolates the timed sector through retry before returning to the full race', () => {
  const { app, session, writes } = setup()
  const source = requireFixture(session.snapshot().setup)
  const full = driveToFinish(session)
  expect(full.practiceOnly).toBeUndefined()
  const coaching = requireFixture(session.coaching())
  const sector = requireFixture(coaching.laps[0]?.find(({ gate }) => gate === 2))
  const start = requireFixture(coaching.route.path.points[sector.from])
  const finish = requireFixture(coaching.route.path.points[sector.to])
  for (const write of writes) write.mockClear()

  app.dispatch({ type: 'practice-sector', gate: 2 })
  expect(app.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
  expect(session.snapshot()).toMatchObject({ setup: { sectorPractice: { gate: 2, source }, car: source.car,
    mode: 'time-trial', laps: 1, playerTuning: source.playerTuning, weather: 'snowstorm', lighting: 'night' }, result: null,
    state: { vehicles: [{ player: true, speed: 0 }] } })
  expectRaceTuning(session.snapshot(), source.car, requireFixture(source.playerTuning))
  expect(Math.abs(playerX(session) - start.x)).toBeLessThan(35)
  const runId = session.snapshot().runId
  const practice = driveToFinish(session)
  expect(practice).toMatchObject({ practiceOnly: true, newRecord: false, highScores: [] })
  expect(practice.playerTime).toBeGreaterThan(0)
  expect(practice.playerTime).toBeLessThan(full.playerTime ?? 0)
  expect(Math.abs(playerX(session) - finish.x)).toBeLessThan(15)
  expect(session.snapshot().telemetry.latestSplit).toMatchObject({ gate: 2, time: practice.playerTime })
  expect(app.snapshot()).toMatchObject({ paused: true, overlay: { type: 'results' }, newTimeMedal: null })
  expect(session.diagnosticsReport()).toBeNull()
  expect(session.proofCaptureResult()).toBeNull()

  app.dispatch({ type: 'restart-race' })
  expect(session.snapshot().runId).not.toBe(runId)
  expect(Math.abs(playerX(session) - start.x)).toBeLessThan(35)
  expect(driveToFinish(session).playerTime).toBe(practice.playerTime)
  for (const write of writes) expect(write).not.toHaveBeenCalled()

  app.dispatch({ type: 'return-to-full-race' })
  expect(app.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
  expect(session.snapshot()).toMatchObject({ result: null, ghostOrigin: 'personal' })
  expect(session.snapshot().setup).toEqual(source)
  expect(playerX(session)).toBeLessThan(start.x)
})

it('rejects practice while racing and invalid gates after a finish', () => {
  const { app, session } = setup()
  const originalRun = session.snapshot().runId
  app.dispatch({ type: 'practice-sector', gate: 2 })
  app.dispatch({ type: 'return-to-full-race' })
  expect(session.snapshot().runId).toBe(originalRun)
  const result = driveToFinish(session)
  expect(session.coaching()).toBeDefined()
  for (const gate of [-1, 0, 1.5, 5, Number.NaN]) app.dispatch({ type: 'practice-sector', gate })
  app.dispatch({ type: 'return-to-full-race' })
  expect(session.snapshot().runId).toBe(originalRun)
  expect(session.snapshot().result).toBe(result)
  expect(app.snapshot().overlay.type).toBe('results')
})

it('requires a sector analysis of the completed run', () => {
  const { app, session } = setup(null)
  const result = driveToFinish(session)
  const originalRun = session.snapshot().runId
  expect(session.coaching()).toBeUndefined()
  app.dispatch({ type: 'practice-sector', gate: 2 })
  expect(session.snapshot().runId).toBe(originalRun)
  expect(session.snapshot().result).toBe(result)
  expect(app.snapshot().overlay.type).toBe('results')
})
