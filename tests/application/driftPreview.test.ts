import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import type { AppCommand } from '@/application/appState'
import type { Preferences, TrackStore } from '@/application/ports/storage'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { RaceSession } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { newQuestLedger } from '@/domain/progression/quests'
import { DEFAULT_DRIFT_BUILD, DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { resolveDriftCalibration } from '@/domain/race/driftCalibration'
import { sprint } from '@/domain/race/driftLayouts'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { driftSprintInputs, type DriftSegment } from '../fixtures/driftInputs'
import { requireFixture } from '../fixtures/requireFixture'

const originalTrack = createStarterTrack(asTrackId('before-drift'), 1)
const preferences: Preferences = { car: 'red', difficulty: 'hard', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }
const input = { steering: 0, throttle: 1, braking: false }
const openDrift = { type: 'open-drift' } satisfies AppCommand
const startDrift = { type: 'start-drift', layout: sprint, car: 'blue' } satisfies AppCommand

function fixture(owner = true, saved: Preferences = preferences) {
  const ordinary: CloudAccount = {
    userId: 'driver', accountKind: 'registered', progress: {
      driverProgress: { totalXp: 0, mastery: {} }, ledger: newQuestLedger(0),
      equippedOutfits: {}, ownedOutfits: [], revision: 1, legacyImported: true,
    },
  }
  let account: CloudAccount = owner ? { ...ordinary, ownerPremium: true } : ordinary
  const accountResponse = vi.fn(async () => account)
  const cloud = {
    snapshot: () => account, accountEpoch: () => 1,
    signIn: accountResponse, refresh: accountResponse, initialize: accountResponse,
    claim: accountResponse, equipOutfit: accountResponse, paint: accountResponse, signOut: vi.fn(async () => undefined),
    startCareerRace: vi.fn(), finishCareerRace: vi.fn(), recordActivity: vi.fn(),
  } satisfies CloudProgressPort
  const trackStore = {
    list: () => [originalTrack], find: id => id === originalTrack.id ? originalTrack : undefined,
    save: vi.fn(() => true), remove: vi.fn(() => true),
  } satisfies TrackStore
  const scores = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghosts = { load: vi.fn(() => null), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const storage = { get: () => null, set: vi.fn(() => true), remove: vi.fn(() => true) }
  const lastRaceStore = { save: vi.fn(() => true), load: () => null }
  const preferencesStore = { load: () => saved, save: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const geometry = new TrackGeometryService()
  const race = new RaceSession({ geometry, scoreStore: scores, ghostStore: ghosts, drivingTicks, flushDrivingTime,
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    random: { next: () => 0.5 } })
  const app = new AppController({ geometry, trackStore, scoreStore: scores, raceSession: race, cloudProgress: cloud,
    cloudActivityQueue: new CloudActivityQueue(storage), careerDiagnosticStorage: storage, isOnline: () => true,
    preferencesStore, lastRaceStore, createTrackId: () => asTrackId('drift-preview'), now: () => 1000 })
  app.setCloudForeground(false)
  onTestFinished(() => app.destroy())
  const writes = [trackStore.save, scores.record, ghosts.record, drivingTicks, flushDrivingTime, preferencesStore.save,
    lastRaceStore.save, cloud.startCareerRace, cloud.finishCareerRace, cloud.recordActivity, storage.set, storage.remove]
  return { app, race, writes, ghosts, preferencesStore, revokeOwner: () => { account = ordinary } }
}

async function launch(app: AppController): Promise<void> {
  app.dispatch(openDrift)
  expect(app.snapshot().overlay).toEqual({ type: 'drift' })
  app.dispatch(startDrift)
  await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true, overlay: { type: 'none' } }))
}

function replay(race: RaceSession, segments: readonly DriftSegment[]): void {
  for (const [duration, steering, brakeTicks] of segments) {
    for (let tick = 0; tick < duration; tick++) {
      race.advance(RACE_TICK_SECONDS, { ...input, steering, braking: tick < brakeTicks })
    }
  }
}

describe('owner Drift preview', () => {
  it('blocks direct open and launch commands from an ordinary account', async () => {
    const { app, race } = fixture(false)
    app.dispatch(openDrift)
    app.dispatch(startDrift)
    await vi.dynamicImportSettled()
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
    expect(race.snapshot().setup).toBeNull()
  })

  it('requires live owner privilege after opening the preview', async () => {
    const { app, race, revokeOwner } = fixture()
    app.dispatch(openDrift)
    expect(app.snapshot().overlay).toEqual({ type: 'drift' })
    revokeOwner()
    app.dispatch(startDrift)
    await vi.dynamicImportSettled()
    expect(app.snapshot().mode).toBe('home')
    expect(race.snapshot().setup).toBeNull()
  })

  it('discards a pending launch even if the owner reopens Drift before it finishes loading', async () => {
    const { app, race } = fixture()
    app.dispatch(openDrift)
    app.dispatch(startDrift)
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toEqual({ type: 'none' })
    app.dispatch(openDrift)
    await vi.dynamicImportSettled()
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'drift' } })
    expect(race.snapshot().state).toBeNull()
  })

  it('launches from Home, pauses, restarts and restores the previous course without writes', async () => {
    const { app, race, writes, ghosts } = fixture()
    await launch(app)
    const first = race.snapshot()
    expect(first.setup).toMatchObject({ car: 'blue', editorTestDrive: true, laps: 1 })
    expect(first.setup?.driftTrial).toBeDefined()
    expect(first.state?.vehicles).toMatchObject([{ player: true, car: 'blue' }])
    expect(first.track).not.toBe(originalTrack)
    race.advance((first.state?.countdown ?? 0) + 0.1, input)
    const runningTick = race.snapshot().state?.tick
    expect(runningTick).toBeGreaterThan(0)

    app.dispatch({ type: 'pause-race' })
    expect(app.snapshot()).toMatchObject({ paused: true, overlay: { type: 'pause' } })
    race.advance(0.25, input)
    expect(race.snapshot().state?.tick).toBe(runningTick)
    app.dispatch({ type: 'restart-race' })
    expect(app.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
    expect(race.snapshot()).toMatchObject({ track: first.track, setup: first.setup, state: { tick: 0 } })
    expect(race.snapshot().runId).not.toBe(first.runId)

    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot()).toMatchObject({ mode: 'home', paused: false, overlay: { type: 'drift' } })
    expect(app.snapshot().currentTrack).toBe(originalTrack)
    expect(race.snapshot().state).toBeNull()
    expect(ghosts.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('isolates the Drift profile from race garage builds in both directions', async () => {
    const saved = { ...preferences, playerBuilds: { ...DEFAULT_PLAYER_BUILDS, blue: {
      speed: 3, acceleration: 10, handling: 10, braking: 1, offroad: 1,
    } } }
    const before = structuredClone(saved)
    const { app, race, writes } = fixture(true, saved)
    await launch(app)
    expect(race.snapshot().setup?.playerTuning).toBeUndefined()
    expect(race.snapshot().state?.playerPhysics).toBeUndefined()
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', result: { finished: true, score: 1130 } })
    expect(saved).toEqual(before)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('returns the banked points from a valid finish and starts a fresh run on retry', async () => {
    const { app, race, writes } = fixture()
    await launch(app)
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', result: { finished: true, score: 1130 } })
    app.dispatch(startDrift)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(race.snapshot().setup?.driftTrial?.read().score.banked).toBe(0)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('returns a DNF score to the Drift editor without recording the attempt', async () => {
    const { app, race, writes, ghosts } = fixture()
    await launch(app)
    const started = race.snapshot()
    const trial = requireFixture(started.setup?.driftTrial)
    race.advance(requireFixture(started.state).countdown, input)
    // Drive the entry from the S-bend replay, then let the clock run out.
    replay(race, driftSprintInputs.slice(0, 2))

    const frameSeconds = 0.25
    const frameLimit = Math.ceil(sprint.seconds / frameSeconds)
    for (let frame = 0; frame < frameLimit && app.snapshot().mode === 'race'; frame++) {
      race.advance(frameSeconds, { ...input, throttle: 0 })
    }

    const { score, status } = trial.read()
    expect(status).toBe('dnf')
    expect(score.banked).toBeGreaterThan(0)
    expect(score.bestSlide).toBeGreaterThan(0)
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: {
      type: 'drift', layout: sprint, car: 'blue', result: { finished: false, score: score.banked, bestSlide: score.bestSlide },
    } })
    expect(app.snapshot().currentTrack).toBe(originalTrack)
    expect(race.snapshot().state).toBeNull()
    expect(ghosts.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('ends an active trial when the same account loses its live owner privilege', async () => {
    const { app, race, writes, revokeOwner } = fixture()
    await launch(app)
    revokeOwner()
    race.advance(0.05, input)
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
    expect(app.snapshot().currentTrack).toBe(originalTrack)
    expect(race.snapshot().state).toBeNull()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })
})

describe('owner Drift garage', () => {
  const build = { steering: 1, rearGrip: 8, power: 10, braking: 1 }
  const tune = { type: 'tune-drift', car: 'green' } satisfies AppCommand
  const save = { type: 'save-drift-build', build } satisfies AppCommand

  it('saves only the selected car, restores the same editor and uses that setup on the next run', async () => {
    const { app, race, preferencesStore, writes } = fixture(true, { ...preferences, playerBuilds: DEFAULT_PLAYER_BUILDS })
    app.dispatch(openDrift)
    const editor = app.snapshot().overlay
    app.dispatch(tune)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift-garage', car: 'green' })
    app.dispatch(save)
    const expected = { ...preferences, playerBuilds: DEFAULT_PLAYER_BUILDS, driftBuilds: { ...DEFAULT_DRIFT_BUILDS, green: build } }
    expect(preferencesStore.save).toHaveBeenCalledExactlyOnceWith(expected)
    expect(app.snapshot().overlay).toBe(editor)
    expect(app.snapshot().preferences).toEqual(expected)
    app.dispatch({ ...startDrift, car: 'green' })
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(race.snapshot().setup?.driftTrial?.read().calibration).toEqual(resolveDriftCalibration('green', build))
    expect(race.snapshot().setup?.playerTuning).toBeUndefined()
    for (const write of writes) if (write !== preferencesStore.save) expect(write).not.toHaveBeenCalled()
  })

  it('rejects invalid builds and keeps the draft open after a failed commit until retry or back', () => {
    const { app, preferencesStore } = fixture()
    app.dispatch(openDrift)
    const editor = app.snapshot().overlay
    app.dispatch(tune)
    const garage = app.snapshot().overlay
    app.dispatch({ ...save, build: { ...DEFAULT_DRIFT_BUILD, power: 6 } })
    expect(app.snapshot().notice).toContain('Invalid Drift')
    expect(preferencesStore.save).not.toHaveBeenCalled()
    preferencesStore.save.mockReturnValueOnce(false)
    app.dispatch(save)
    expect(app.snapshot().overlay).toBe(garage)
    expect(app.snapshot().notice).toContain('Could not save')
    expect(app.snapshot().preferences.driftBuilds).toBeUndefined()
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toBe(editor)
    expect(app.snapshot().preferences.driftBuilds).toBeUndefined()
    expect(preferencesStore.save).toHaveBeenCalledTimes(1)
  })

  it('denies direct writes, guests and a revoked session', () => {
    for (const owner of [false, true]) {
      const { app, preferencesStore, revokeOwner } = fixture(owner)
      app.dispatch(tune)
      app.dispatch(save)
      expect(app.snapshot().overlay.type).toBe('none')
      app.dispatch(openDrift)
      app.dispatch(save)
      app.dispatch(tune)
      expect(app.snapshot().overlay.type).toBe(owner ? 'drift-garage' : 'none')
      revokeOwner()
      app.dispatch(save)
      app.dispatch({ type: 'close-overlay' })
      expect(app.snapshot().overlay.type).toBe('none')
      expect(preferencesStore.save).not.toHaveBeenCalled()
    }
  })

  it('prevents general settings from creating or replacing Drift setups', () => {
    const { app } = fixture()
    app.dispatch({ type: 'set-preferences', preferences: { ...preferences, driftBuilds: DEFAULT_DRIFT_BUILDS } })
    expect(app.snapshot().preferences.driftBuilds).toBeUndefined()
    app.dispatch(openDrift)
    app.dispatch(tune)
    app.dispatch(save)
    app.dispatch({ type: 'close-overlay' })
    app.dispatch({ type: 'set-preferences', preferences: { ...preferences, car: 'blue' } })
    expect(app.snapshot().preferences).toMatchObject({ car: 'blue', driftBuilds: { green: build } })
  })
})
