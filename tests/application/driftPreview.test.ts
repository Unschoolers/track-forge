import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import type { AppCommand, TrackLibraryPurpose } from '@/application/appState'
import { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { Preferences, TrackStore } from '@/application/ports/storage'
import type { DriftBestStore } from '@/application/ports/driftBestStore'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { RaceSession } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { newQuestLedger } from '@/domain/progression/quests'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { DEFAULT_DRIFT_BUILD, DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { resolveDriftCalibration } from '@/domain/race/driftCalibration'
import { circuit, sprint, street } from '@/domain/race/driftLayouts'
import { stepDriftRun } from '@/domain/race/driftRun'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { BrowserDriftBestRepository } from '@/infrastructure/storage/driftBestRepository'
import { BrowserDriftCourseRepository } from '@/infrastructure/storage/driftCourseRepository'
import { driftSprintInputs, type DriftSegment } from '../fixtures/driftInputs'
import { NearbyNetwork } from '../fixtures/nearbyNetwork'
import { requireFixture } from '../fixtures/requireFixture'

const originalTrack = createStarterTrack(asTrackId('before-drift'), 1)
const preferences: Preferences = { car: 'red', difficulty: 'hard', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }
const manualPreferences: Preferences = { ...preferences, pedalMode: 'manual' }
const input = { steering: 0, throttle: 1, braking: false }
const openDrift = { type: 'open-drift' } satisfies AppCommand
const raceLibrary = { type: 'open-track-library', purpose: 'race' } satisfies AppCommand
const editLibrary = { type: 'open-track-library', purpose: 'edit' } satisfies AppCommand
const createDrift = { type: 'open-track-name', purpose: 'create' } satisfies AppCommand
const startDrift = { type: 'start-drift', layout: sprint, car: 'blue' } satisfies AppCommand

function fixture(owner: boolean | 'guest' = true, saved: Preferences = preferences, nearby?: NearbyRace,
  driftBests?: DriftBestStore) {
  const accountKind = owner === 'guest' ? 'guest' : 'registered'
  const ordinary: CloudAccount = {
    userId: 'driver', accountKind, progress: {
      driverProgress: { totalXp: 0, mastery: {} }, ledger: newQuestLedger(0),
      equippedOutfits: {}, ownedOutfits: [], revision: 1, legacyImported: true,
    },
  }
  let account: CloudAccount | undefined = owner === true ? { ...ordinary, ownerPremium: true } : ordinary
  let epoch = 1
  const accountResponse = vi.fn(async () => requireFixture(account))
  const cloud = {
    snapshot: () => account, accountEpoch: () => epoch,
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
  const courseValues = new Map<string, string>()
  const courseStorage = {
    get: vi.fn((key: string) => courseValues.get(key) ?? null),
    set: vi.fn((key: string, value: string) => { courseValues.set(key, value); return true }),
    remove: (key: string) => courseValues.delete(key),
  }
  const courses = new BrowserDriftCourseRepository(courseStorage)
  const lastRaceStore = { save: vi.fn(() => true), load: () => null }
  const preferencesStore = { load: () => saved, save: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const geometry = new TrackGeometryService()
  const race = new RaceSession({ geometry, scoreStore: scores, ghostStore: ghosts, drivingTicks, flushDrivingTime,
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    random: { next: () => 0.5 } })
  let courseId = 0
  const app = new AppController({ geometry, trackStore, scoreStore: scores, raceSession: race, cloudProgress: cloud, nearby,
    driftCourses: courses, ...(driftBests ? { driftBests } : {}),
    cloudActivityQueue: new CloudActivityQueue(storage), careerDiagnosticStorage: storage, isOnline: () => true,
    preferencesStore, lastRaceStore, createTrackId: () => asTrackId(`drift-course-${++courseId}`), now: () => 1000 })
  app.setCloudForeground(false)
  onTestFinished(() => app.destroy())
  const writes = [trackStore.save, trackStore.remove, scores.record, scores.removeTrack, ghosts.record, ghosts.removeTrack,
    drivingTicks, flushDrivingTime, preferencesStore.save,
    lastRaceStore.save, cloud.startCareerRace, cloud.finishCareerRace, cloud.recordActivity, storage.set, storage.remove]
  return { app, race, writes, ghosts, preferencesStore, courses, courseStorage, trackStore,
    nextEpoch: () => { epoch++ },
    setAccount: (next: CloudAccount | undefined) => { account = next },
    switchAccount: (next: CloudAccount) => { account = next; epoch++ }, ordinary }
}

function driftBestStore() {
  const values = new Map<string, string>()
  const repository = new BrowserDriftBestRepository({
    get: key => values.get(key) ?? null,
    set: (key, value) => { values.set(key, value); return true },
    remove: key => values.delete(key),
  })
  return { load: vi.fn(repository.load.bind(repository)), record: vi.fn(repository.record.bind(repository)) }
}

async function launch(app: AppController): Promise<void> {
  app.dispatch(openDrift)
  expect(app.snapshot().overlay).toEqual({ type: 'drift' })
  app.dispatch(startDrift)
  await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true, overlay: { type: 'none' } }))
}

async function startPreset(app: AppController): Promise<void> {
  app.dispatch(raceLibrary)
  app.dispatch({ type: 'new-drift-course', route: 'point-to-point' })
  expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true, layout: sprint })
  app.dispatch(startDrift)
  await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true,
    overlay: { type: 'none' } }))
}

function replay(race: RaceSession, segments: readonly DriftSegment[]): void {
  for (const [duration, steering, brakeTicks] of segments) {
    for (let tick = 0; tick < duration; tick++) {
      race.advance(RACE_TICK_SECONDS, { ...input, steering, braking: tick < brakeTicks })
    }
  }
}

function streetPoint(point: { readonly x: number; readonly y: number }) {
  return requireFixture(street([point])[0])
}

describe('player Solo Drift preview', () => {
  it.each([false, 'guest'] as const)('lets a non-owner %s account launch a preset without owner privilege', async account => {
    const { app, race } = fixture(account)
    expect(app.snapshot().driftAvailable).toBe(true)
    await startPreset(app)
    expect(race.snapshot().setup).toMatchObject({ car: 'blue', editorTestDrive: true })
    expect(race.snapshot().setup?.driftTrial).toBeDefined()
  })

  it('excludes rehearsal and signed-out accounts', async () => {
    const { app, race, setAccount, ordinary } = fixture(false)
    setAccount({ ...ordinary, rehearsal: {
      runId: '00000000-0000-4000-8000-000000000001', seasonId: 'forge-pass', expiresAt: 1,
    } })
    app.dispatch(raceLibrary)
    app.dispatch({ type: 'new-drift-course', route: 'point-to-point' })
    expect(app.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
    expect(app.snapshot().driftLibrary).toBeUndefined()
    setAccount(undefined)
    app.dispatch(raceLibrary)
    app.dispatch({ type: 'new-drift-course', route: 'point-to-point' })
    expect(app.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
    expect(app.snapshot().driftLibrary).toBeUndefined()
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
    const driftBests = driftBestStore()
    const { app, race, writes, ghosts } = fixture(true, preferences, undefined, driftBests)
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
    expect(driftBests.record).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('isolates the Drift profile from race garage builds in both directions', async () => {
    const saved = { ...manualPreferences, playerBuilds: { ...DEFAULT_PLAYER_BUILDS, blue: {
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
    const { app, race, writes } = fixture(true, manualPreferences)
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
    const { app, race, writes, ghosts } = fixture(true, manualPreferences)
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

  it.each(['account switch', 'epoch change', 'sign-out', 'rehearsal'] as const)(
    'ends an active trial on %s without recording a result', async change => {
      const bests = driftBestStore()
      const { app, race, writes, ordinary, setAccount, nextEpoch, switchAccount } = fixture(false, preferences, undefined, bests)
      await startPreset(app)
      if (change === 'account switch') switchAccount({ ...ordinary, userId: 'other-driver' })
      else if (change === 'epoch change') nextEpoch()
      else if (change === 'sign-out') setAccount(undefined)
      else setAccount({ ...ordinary, rehearsal: {
        runId: '00000000-0000-4000-8000-000000000001', seasonId: 'forge-pass', expiresAt: 1,
      } })
      race.advance(0.05, input)
      expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' }, currentTrack: originalTrack })
      expect(race.snapshot().state).toBeNull()
      expect(bests.record).not.toHaveBeenCalled()
      for (const write of writes) expect(write).not.toHaveBeenCalled()
    })
})

describe('Solo Drift personal bests', () => {
  it('isolates bests by account and preserves the existing owner record', () => {
    const bests = driftBestStore()
    const target = { key: '[1,null,"geometry",1,30,"blue",5,5,5,5]', seconds: 30 }
    const adminBest = { score: 120, elapsed: 12 }
    bests.record('driver', target, adminBest)
    bests.record('guest_abc', target, { score: 80, elapsed: 10 })
    expect(bests.load('driver', target)).toEqual(adminBest)
    expect(bests.load('guest_abc', target)).toEqual({ score: 80, elapsed: 10 })
    expect(bests.load('other-driver', target)).toBeNull()
  })

  it('records the 1130 finish as a local best and loads it again on retry', async () => {
    const driftBests = driftBestStore()
    const { app, race, writes, ghosts } = fixture(true, manualPreferences, undefined, driftBests)
    await startPreset(app)
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true,
      result: { finished: true, score: 1130, newBest: true }, bests: { blue: { score: 1130 } } })
    const target = requireFixture(driftBests.record.mock.calls[0]?.[1])
    expect(driftBests.record).toHaveBeenCalledExactlyOnceWith('driver', target,
      expect.objectContaining({ score: 1130 }))

    app.dispatch(startDrift)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true,
      result: { finished: true, score: 1130 }, bests: { blue: { score: 1130 } } })
    expect(app.snapshot().overlay).not.toMatchObject({ result: { newBest: true } })
    expect(driftBests.load).toHaveBeenCalledWith('driver', target)
    expect(driftBests.record).toHaveBeenCalledTimes(2)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
    app.dispatch({ type: 'prepare-drift' })
    app.dispatch({ type: 'tune-drift', car: 'blue' })
    app.dispatch({ type: 'save-player-builds', car: 'blue', builds: DEFAULT_PLAYER_BUILDS, driftBuilds: { ...DEFAULT_DRIFT_BUILDS, blue: { ...DEFAULT_DRIFT_BUILD, power: 4 } } })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toEqual(expect.objectContaining({ type: 'drift', car: 'blue', bests: {} }))
    app.dispatch({ type: 'tune-drift', car: 'blue' })
    app.dispatch({ type: 'save-player-builds', car: 'blue', builds: DEFAULT_PLAYER_BUILDS, driftBuilds: DEFAULT_DRIFT_BUILDS })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', car: 'blue', bests: { blue: { score: 1130 } } })
    expect(ghosts.load).not.toHaveBeenCalled()
  })

  it('keeps a completed result visible when local best storage fails', async () => {
    const driftBests = driftBestStore()
    driftBests.record.mockImplementation(() => { throw new Error('storage unavailable') })
    const { app, race, writes } = fixture(true, manualPreferences, undefined, driftBests)
    await startPreset(app)
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true, layout: sprint, car: 'blue',
      result: { finished: true, score: 1130, bestUnavailable: true } })
    expect(driftBests.record).toHaveBeenCalledOnce()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('does not save abandoned or restarted runs', async () => {
    const driftBests = driftBestStore()
    const { app, race } = fixture(true, manualPreferences, undefined, driftBests)
    await startPreset(app)
    app.dispatch({ type: 'restart-race' })
    expect(race.snapshot().setup?.driftTrial?.read().score.banked).toBe(0)
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true })
    expect(driftBests.record).not.toHaveBeenCalled()
  })
})

describe('Drift pedals', () => {
  const red = { steering: 6, rearGrip: 4, power: 7, braking: 3 }
  const entry = [
    [100, input],
    [6, { ...input, steering: -1, braking: true }],
    [30, { ...input, steering: -1 }],
  ] as const

  // Auto and a held manual pedal both arrive at RaceSession as full throttle.
  // Two ticks per frame catch a taper that samples speed only once per frame.
  function driveEntry(race: RaceSession, auto: boolean) {
    const trial = requireFixture(race.snapshot().setup?.driftTrial)
    let expected = trial.read()
    let tapered = false
    for (const [ticks, pedals] of entry) {
      for (let tick = 0; tick < ticks; tick++) {
        const mapped = auto ? applyDriftAutoThrottle(expected, pedals) : pedals
        if (!pedals.braking && mapped.throttle < 1) tapered = true
        expected = stepDriftRun(expected, mapped)
        if (tick % 2 === 1) race.advance(2 * RACE_TICK_SECONDS, pedals)
      }
    }
    expect(tapered).toBe(auto)
    expect(trial.read().driver).toEqual(expected.driver)
    expect(trial.read().score).toEqual(expected.score)
  }

  it.each(['auto', 'manual', 'unset'] as const)('uses %s pedals through recovery and restart', async mode => {
    const { app, race } = fixture(true, {
      ...preferences, driftBuilds: { ...DEFAULT_DRIFT_BUILDS, red },
      ...(mode === 'unset' ? {} : { pedalMode: mode }),
    })
    app.dispatch(openDrift)
    app.dispatch({ type: 'start-drift', layout: circuit, car: 'red' })
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    driveEntry(race, mode !== 'manual')
    race.resetPlayer()
    expect(race.snapshot().setup?.driftTrial?.read().driver.speed).toBe(0)
    driveEntry(race, mode !== 'manual')
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'restart-race' })
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    driveEntry(race, mode !== 'manual')
  })
})

describe('Drift garage', () => {
  const build = { steering: 1, rearGrip: 8, power: 10, braking: 1 }
  const tune = { type: 'tune-drift', car: 'green' } satisfies AppCommand
  const save = { type: 'save-player-builds', builds: DEFAULT_PLAYER_BUILDS, car: 'green',
    driftBuilds: { ...DEFAULT_DRIFT_BUILDS, green: build } } satisfies AppCommand

  it('saves only the selected car, restores the same editor and uses that setup on the next run', async () => {
    const { app, race, preferencesStore, writes } = fixture(true, { ...preferences, playerBuilds: DEFAULT_PLAYER_BUILDS })
    app.dispatch(openDrift)
    const editor = app.snapshot().overlay
    app.dispatch(tune)
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'drift', car: 'green' })
    app.dispatch(save)
    app.dispatch({ type: 'close-overlay' })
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

  it('validates both budgets before committing the two cars together', () => {
    const { app, preferencesStore } = fixture()
    app.dispatch(openDrift)
    app.dispatch(tune)
    const builds = { ...DEFAULT_PLAYER_BUILDS, blue: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 6, acceleration: 4 } }
    const invalid = { ...builds, blue: { ...builds.blue, speed: 7 } }
    app.dispatch({ ...save, builds: invalid })
    expect(preferencesStore.save).not.toHaveBeenCalled()
    expect(app.snapshot().preferences.driftBuilds).toBeUndefined()
    app.dispatch({ ...save, builds })
    expect(preferencesStore.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ playerBuilds: builds, driftBuilds: save.driftBuilds }))
    app.dispatch({ ...save, builds: DEFAULT_PLAYER_BUILDS, driftBuilds: { ...save.driftBuilds, green: { ...build, braking: 2 } } })
    expect(preferencesStore.save).toHaveBeenCalledOnce()
    expect(app.snapshot().preferences.playerBuilds).toEqual(builds)
    expect(app.snapshot().preferences.driftBuilds).toEqual(save.driftBuilds)
  })

  it('rejects invalid builds and keeps the draft open after a failed commit until retry or back', () => {
    const { app, preferencesStore } = fixture()
    app.dispatch(openDrift)
    const editor = app.snapshot().overlay
    app.dispatch(tune)
    const garage = app.snapshot().overlay
    app.dispatch({ ...save, driftBuilds: { ...DEFAULT_DRIFT_BUILDS, green: { ...DEFAULT_DRIFT_BUILD, power: 6 } } })
    expect(app.snapshot().notice).toContain('Invalid tuning')
    expect(preferencesStore.save).not.toHaveBeenCalled()
    preferencesStore.save.mockReturnValueOnce(false)
    app.dispatch(save)
    expect(app.snapshot().overlay).toMatchObject({ ...garage, driftDraft: { builds: save.driftBuilds } })
    expect(app.snapshot().notice).toContain('could not be saved')
    expect(app.snapshot().preferences.driftBuilds).toBeUndefined()
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toBe(editor)
    expect(app.snapshot().preferences.driftBuilds).toBeUndefined()
    expect(preferencesStore.save).toHaveBeenCalledTimes(1)
  })

  it.each([false, 'guest'] as const)('lets a signed-in player tune Drift while keeping direct writes closed (%s)', account => {
    const { app, preferencesStore } = fixture(account)
    app.dispatch(tune)
    app.dispatch(save)
    expect(app.snapshot().overlay.type).toBe('none')
    app.dispatch(raceLibrary)
    app.dispatch({ type: 'new-drift-course', route: 'point-to-point' })
    app.dispatch(tune)
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'drift', car: 'green' })
    app.dispatch(save)
    expect(preferencesStore.save).toHaveBeenCalledOnce()
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', car: 'green' })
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

describe('Drift course library', () => {
  const name = 'Parking lot loop'
  const layout = { ...circuit, laps: 1, seconds: 28, points: circuit.points.map((point, index) =>
    index === 0 ? { ...point, x: point.x + 10 } : point) }
  const save = { type: 'save-drift-course', name, copy: false } satisfies AppCommand
  const close = { type: 'close-overlay' } satisfies AppCommand
  const seed = { id: 'saved-loop', name, layout, revision: 0 }

  function openFrom(app: AppController, purpose: TrackLibraryPurpose): void {
    app.dispatch({ type: 'open-track-library', purpose })
    expect(app.snapshot().overlay).toMatchObject({ type: 'track-library', purpose })
  }

  function commit(app: AppController, name = 'Parking lot loop', copy = false): void {
    app.dispatch({ type: 'save-current-track' })
    app.dispatch({ type: 'save-drift-course', name, copy })
  }

  it.each(['race', 'edit'] as const)('projects the owner’s courses directly in the %s library', purpose => {
    const { app, courses, courseStorage } = fixture()
    const owned = courses.save('driver', seed)
    courses.save('other-driver', { ...seed, id: 'other-course', name: 'Other owner' })
    courseStorage.set.mockClear()
    openFrom(app, purpose)
    expect(app.snapshot().driftLibrary).toEqual({ courses: [owned] })
    app.dispatch(close)
    expect(app.snapshot()).toMatchObject({ overlay: { type: 'none' }, tracks: [originalTrack] })
    expect(app.snapshot().driftLibrary).toBeUndefined()
    expect(courseStorage.set).not.toHaveBeenCalled()
  })

  it('reads Drift on entry and keeps the list out of nested overlay return targets', () => {
    const { app, courses, courseStorage } = fixture()
    const owned = courses.save('driver', seed)
    courseStorage.get.mockClear()
    app.dispatch(raceLibrary)
    expect(app.snapshot().driftLibrary).toEqual({ courses: [owned] })
    app.dispatch({ type: 'select-track', id: originalTrack.id })
    expect(app.snapshot().driftLibrary).toEqual({ courses: [owned] })
    expect(courseStorage.get).toHaveBeenCalledOnce()

    app.dispatch(createDrift)
    expect(app.snapshot().overlay).toEqual({ type: 'track-name', purpose: 'create',
      returnTo: { type: 'track-library', purpose: 'race' } })
    expect(app.snapshot().driftLibrary).toBeUndefined()
    app.dispatch({ type: 'choose-drift-course', id: owned.id })
    expect(app.snapshot().overlay.type).toBe('track-name')
    expect(courseStorage.get).toHaveBeenCalledOnce()
    app.dispatch(close)
    expect(app.snapshot().driftLibrary).toEqual({ courses: [owned] })
  })

  it('keeps regular tracks selectable if saved Drift courses fail to load', () => {
    const { app, courseStorage } = fixture()
    courseStorage.get.mockReturnValueOnce('{')
    app.dispatch(editLibrary)
    expect(app.snapshot()).toMatchObject({ overlay: { type: 'track-library', purpose: 'edit' },
      tracks: [originalTrack], driftLibrary: { courses: [], problem: 'Saved Drift course data is invalid.' } })
    app.dispatch({ type: 'select-track-for-edit', id: originalTrack.id })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', currentTrack: originalTrack, overlay: { type: 'none' } })
    expect(app.snapshot().driftEditor).toBeUndefined()
    expect(app.snapshot().driftLibrary).toBeUndefined()
  })

  it('opens the saved course in the editor only after resolving a dirty Open request', () => {
    const { app, courses } = fixture()
    const owned = courses.save('driver', seed)
    app.dispatch(editLibrary)
    app.dispatch({ type: 'choose-drift-course', id: owned.id })
    app.dispatch({ type: 'set-drift-rules', seconds: 30, laps: 1 })
    app.dispatch({ type: 'open-editor-menu' })
    app.dispatch(editLibrary)
    expect(app.snapshot().overlay).toEqual({ type: 'editor-exit' })
    expect(app.snapshot().driftLibrary).toBeUndefined()
    app.dispatch({ type: 'resolve-editor-exit', choice: 'cancel' })
    expect(app.snapshot().driftEditor?.seconds).toBe(30)
    app.dispatch({ type: 'open-editor-menu' })
    app.dispatch(editLibrary)
    app.dispatch({ type: 'resolve-editor-exit', choice: 'discard' })
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'track-library', purpose: 'edit' },
      driftLibrary: { courses: [owned] } })
    app.dispatch(close)
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' },
      driftEditor: { course: owned, seconds: layout.seconds } })
  })

  it('does not restore a deleted course when returning from the private editor library', () => {
    const { app, courses } = fixture()
    courses.save('driver', seed)
    const priorEditor = app.snapshot().editor
    openFrom(app, 'edit')
    app.dispatch({ type: 'choose-drift-course', id: seed.id })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' },
      editor: { points: street(layout.points), routeKind: 'circuit' },
      driftEditor: { source: 'edit', car: 'red', course: { id: seed.id }, seconds: 28, laps: 1 } })
    app.dispatch(editLibrary)
    app.dispatch({ type: 'delete-drift-course', id: seed.id })
    expect(app.snapshot().driftLibrary).toEqual({ courses: [] })
    app.dispatch(close)
    expect(courses.list('driver')).toEqual([])
    expect(app.snapshot().driftEditor).toBeUndefined()
    expect(app.snapshot()).toMatchObject({ mode: 'home', currentTrack: originalTrack, editor: priorEditor,
      overlay: { type: 'none' } })
  })

  it('edits and saves only the private course, then reloads it without normal race history', async () => {
    const driftBests = driftBestStore()
    const { app, race, courses, courseStorage, writes, ghosts } = fixture(true, preferences, undefined, driftBests)
    const original = courses.save('driver', seed)
    courseStorage.set.mockClear()
    openFrom(app, 'edit')
    app.dispatch({ type: 'choose-drift-course', id: seed.id })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, driftEditor: { course: original } })
    const moved = { x: 655, y: 860 }
    app.dispatch({ type: 'editor', command: { type: 'move-point', index: 0, point: moved } })
    app.dispatch({ type: 'set-drift-rules', seconds: 30, laps: 2 })
    app.dispatch({ type: 'save-current-track' })
    expect(app.snapshot().overlay).toEqual({ type: 'drift-save' })
    app.dispatch(save)
    const persisted = new BrowserDriftCourseRepository(courseStorage)
    const saved = requireFixture(persisted.list('driver')[0])
    expect(saved).toMatchObject({ name, layout: { ...layout, seconds: 30, laps: 2,
      points: circuit.points }, revision: 2 })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, driftEditor: { course: saved } })

    app.dispatch(editLibrary)
    app.dispatch({ type: 'choose-drift-course', id: saved.id })
    app.dispatch({ type: 'select-drift-car', car: 'green' })
    app.dispatch({ type: 'test-drive-editor' })
    await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true }))
    const first = race.snapshot()
    expect(first.setup).toMatchObject({ mode: 'time-trial', car: 'green', laps: 2 })
    expect(first.setup?.driftTrial?.read()).toMatchObject({ limitTicks: 1800, course: { closed: true, laps: 2 } })
    expect(first.track?.points[0]).toMatchObject({ x: 655, y: 860 })
    race.advance(requireFixture(first.state).countdown + RACE_TICK_SECONDS, input)
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'restart-race' })
    expect(race.snapshot()).toMatchObject({ setup: first.setup, track: first.track, state: { tick: 0 } })
    expect(race.snapshot().runId).not.toBe(first.runId)
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, driftEditor: { course: saved } })
    app.dispatch(editLibrary)
    expect(app.snapshot()).toMatchObject({ overlay: { type: 'track-library', purpose: 'edit' } })
    app.dispatch({ type: 'delete-drift-course', id: saved.id })
    expect(courses.list('driver')).toEqual([])
    expect(courseStorage.set).toHaveBeenCalledTimes(2)
    expect(race.snapshot().state).toBeNull()
    expect(ghosts.load).not.toHaveBeenCalled()
    expect(driftBests.record).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('retains the private editor after invalid rules and rejects stale saves and deletes', () => {
    const { app, courses, courseStorage } = fixture()
    const first = courses.save('driver', seed)
    openFrom(app, 'edit')
    app.dispatch({ type: 'choose-drift-course', id: first.id })
    const editor = app.snapshot().driftEditor
    courseStorage.set.mockClear()
    app.dispatch({ type: 'set-drift-rules', seconds: 301, laps: 2 })
    expect(app.snapshot().notice).toContain('Invalid Drift')
    expect(app.snapshot().driftEditor).toEqual(editor)
    expect(courseStorage.set).not.toHaveBeenCalled()

    const second = courses.save('driver', { ...first, name: 'Changed elsewhere' })
    courseStorage.set.mockClear()
    commit(app, name)
    expect(app.snapshot().notice).toContain('changed since it was loaded')
    expect(app.snapshot().driftEditor).toEqual(editor)
    expect(courseStorage.set).not.toHaveBeenCalled()
    app.dispatch(editLibrary)
    const third = courses.save('driver', { ...second, name: 'Changed again' })
    courseStorage.set.mockClear()
    app.dispatch({ type: 'delete-drift-course', id: first.id })
    expect(app.snapshot().notice).toContain('changed since it was loaded')
    expect(courses.list('driver')).toEqual([third])
    expect(courseStorage.set).not.toHaveBeenCalled()
  })

  it('updates the selected course in place and gives a saved copy a separate identity', () => {
    const { app, courses } = fixture()
    const first = courses.save('driver', seed)
    openFrom(app, 'edit')
    app.dispatch({ type: 'choose-drift-course', id: first.id })
    app.dispatch({ type: 'set-drift-rules', seconds: 30, laps: 1 })
    app.dispatch({ type: 'save-current-track' })
    app.dispatch(save)
    const edited = { ...layout, seconds: 30 }
    const updated = { ...first, layout: edited, revision: 2 }
    expect(courses.list('driver')).toEqual([updated])

    app.dispatch({ type: 'set-drift-rules', seconds: layout.seconds, laps: 1 })
    app.dispatch({ type: 'save-current-track' })
    app.dispatch({ type: 'save-drift-course', name: 'Parking lot copy', copy: true })
    const copy = requireFixture(courses.list('driver').find(course => course.id !== first.id))
    expect(copy).toMatchObject({ name: 'Parking lot copy', layout, revision: 1 })
    expect(courses.list('driver')).toEqual([updated, copy])
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, driftEditor: { course: copy } })
  })

  it.each(['sign-out', 'new epoch'] as const)('blocks stale editor mutations, saves and test drives after %s', async change => {
    const { app, race, courses, courseStorage, setAccount, nextEpoch, writes } = fixture()
    const saved = courses.save('driver', seed)
    courseStorage.set.mockClear()
    const originalEditor = app.snapshot().editor
    openFrom(app, 'edit')
    app.dispatch({ type: 'choose-drift-course', id: saved.id })
    if (change === 'sign-out') setAccount(undefined)
    else nextEpoch()
    app.dispatch({ type: 'editor', command: { type: 'add-point', point: streetPoint({ x: 333, y: 444 }) } })
    app.dispatch(save)
    app.dispatch({ type: 'test-drive-editor' })
    await vi.dynamicImportSettled()
    expect(app.snapshot()).toMatchObject({ mode: 'home', currentTrack: originalTrack, editor: originalEditor,
      overlay: { type: 'none' } })
    expect(app.snapshot().driftEditor).toBeUndefined()
    expect(app.snapshot().overlay).not.toEqual({ type: 'drift-save' })
    expect(courses.list('driver')).toEqual([saved])
    expect(race.snapshot().state).toBeNull()
    expect(courseStorage.set).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it.each([false, 'guest'] as const)('keeps a player’s courses private from another account (%s)', account => {
    const { app, courses, courseStorage } = fixture(account)
    const persisted = courses.save('driver', seed)
    const other = courses.save('other-driver', { ...seed, id: 'other-course', name: 'Other account course' })
    courseStorage.set.mockClear()
    openFrom(app, 'race')
    expect(app.snapshot().driftLibrary).toEqual({ courses: [persisted] })
    app.dispatch({ type: 'choose-drift-course', id: persisted.id })
    app.dispatch({ type: 'delete-drift-course', id: persisted.id })
    expect(app.snapshot().overlay).toEqual({ type: 'drift', source: 'race', layout, course: persisted, solo: true })
    expect(app.snapshot().driftLibrary).toBeUndefined()
    app.dispatch(close)
    expect(app.snapshot()).toMatchObject({ overlay: { type: 'track-library', purpose: 'race' },
      driftLibrary: { courses: [persisted] } })
    expect(courses.list('driver')).toEqual([persisted])
    expect(courses.list('other-driver')).toEqual([other])
    expect(courseStorage.set).not.toHaveBeenCalled()
  })

  it.each(['nearby', 'nearby-host', 'cup'] as const)('keeps Drift courses out of the %s picker', purpose => {
    const nearby = new NearbyRace(new NearbyNetwork().endpoint('driver'), () => true)
    const { app, race, courses, courseStorage } = fixture(true, preferences, nearby)
    const persisted = courses.save('driver', seed)
    courseStorage.set.mockClear()
    if (purpose === 'nearby-host') app.dispatch({ type: 'open-nearby' })
    openFrom(app, purpose)
    app.dispatch({ type: 'choose-drift-course', id: persisted.id })
    app.dispatch({ type: 'delete-drift-course', id: persisted.id })
    app.dispatch(startDrift)
    expect(app.snapshot()).toMatchObject({ overlay: { type: 'track-library', purpose }, tracks: [originalTrack] })
    expect(app.snapshot().driftLibrary).toBeUndefined()
    expect(race.snapshot().state).toBeNull()
    expect(courseStorage.set).not.toHaveBeenCalled()
  })

  it.each(['account switch', 'new epoch'] as const)('blocks a stale Solo launch after the session is %s', async change => {
    const driftBests = driftBestStore()
    const { app, race, courses, courseStorage, switchAccount, nextEpoch, ordinary } = fixture(true, preferences, undefined, driftBests)
    const persisted = courses.save('driver', seed)
    courseStorage.set.mockClear()
    openFrom(app, 'race')
    app.dispatch({ type: 'choose-drift-course', id: persisted.id })
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', course: persisted })
    if (change === 'account switch') switchAccount({ ...ordinary, userId: 'other-driver' })
    else nextEpoch()
    app.dispatch({ ...startDrift, layout: persisted.layout })
    app.dispatch({ type: 'delete-drift-course', id: persisted.id })
    await vi.dynamicImportSettled()
    expect(race.snapshot().state).toBeNull()
    expect(courses.list('driver')).toEqual([persisted])
    expect(courseStorage.set).not.toHaveBeenCalled()
    expect(driftBests.record).not.toHaveBeenCalled()
  })

  it.each(['account switch', 'new epoch'] as const)('rejects a stale picker delete after the session is %s', change => {
    const { app, courses, courseStorage, switchAccount, nextEpoch, ordinary } = fixture()
    const owned = courses.save('driver', seed)
    const other = courses.save('other-driver', { ...seed, name: 'Other player’s course' })
    app.dispatch(raceLibrary)
    expect(app.snapshot().driftLibrary).toEqual({ courses: [owned] })
    courseStorage.set.mockClear()
    if (change === 'account switch') switchAccount({ ...ordinary, userId: 'other-driver' })
    else nextEpoch()
    app.dispatch({ type: 'delete-drift-course', id: owned.id })
    expect(app.snapshot().driftLibrary).toEqual({ courses: [change === 'account switch' ? other : owned] })
    expect(courseStorage.set).not.toHaveBeenCalled()
  })
})

describe('Drift course drawing', () => {
  const draw = (route: 'circuit' | 'point-to-point') => ({ type: 'draw-drift-course', route }) satisfies AppCommand
  const customPoints = [
    { x: 160, y: 900 }, { x: 420, y: 900 }, { x: 720, y: 760 }, { x: 980, y: 900 },
  ]

  it.each(['point-to-point', 'circuit'] as const)('opens a blank %s course from track creation without saving', route => {
    const { app, courses, courseStorage } = fixture()
    const priorEditor = app.snapshot().editor
    app.dispatch(createDrift)
    app.dispatch(draw(route))
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' },
      editor: { points: [], routeKind: route }, driftEditor: { source: 'edit', seconds: expect.any(Number), laps: expect.any(Number) } })
    expect(app.snapshot().editor).not.toEqual(priorEditor)
    expect(courses.list('driver')).toEqual([])
    expect(courseStorage.set).not.toHaveBeenCalled()
  })

  it('rejects invalid blank saves and test drives, then saves a valid edited course', async () => {
    const { app, race, courses, courseStorage } = fixture()
    app.dispatch(createDrift)
    app.dispatch(draw('point-to-point'))
    const blank = app.snapshot().driftEditor
    app.dispatch({ type: 'set-drift-rules', seconds: 301, laps: 2 })
    app.dispatch({ type: 'save-current-track' })
    app.dispatch({ type: 'save-drift-course', name: 'Empty', copy: false })
    expect(app.snapshot().driftEditor).toEqual(blank)
    expect(app.snapshot().notice).toBeTruthy()
    expect(courses.list('driver')).toEqual([])
    app.dispatch({ type: 'test-drive-editor' })
    await vi.dynamicImportSettled()
    expect(race.snapshot().state).toBeNull()

    app.dispatch({ type: 'close-overlay' })
    for (const point of customPoints) app.dispatch({ type: 'editor', command: { type: 'add-point', point: streetPoint(point) } })
    app.dispatch({ type: 'test-drive-editor' })
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(race.snapshot().track?.points).toHaveLength(4)
    expect(courseStorage.set).not.toHaveBeenCalled()
    app.dispatch({ type: 'exit-editor-test-drive' })
    app.dispatch({ type: 'save-current-track' })
    app.dispatch({ type: 'save-drift-course', name: 'Short custom', copy: false })
    const saved = requireFixture(courses.list('driver')[0])
    expect(saved.layout.points).toHaveLength(4)
    expect(app.snapshot()).toMatchObject({ mode: 'editor', driftEditor: { course: saved } })
    app.dispatch({ type: 'test-drive-editor' })
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(race.snapshot().track?.points).toHaveLength(4)
    expect(courseStorage.set).toHaveBeenCalledTimes(1)
  })

  it('uses the current circuit after clear and undo, and saves it once when leaving', async () => {
    const { app, race, courses, courseStorage, writes } = fixture()
    app.dispatch(createDrift)
    app.dispatch(draw('circuit'))
    const points = [
      { x: 400, y: 836 }, { x: 1152, y: 836 }, { x: 1344, y: 550 },
      { x: 1152, y: 264 }, { x: 400, y: 264 }, { x: 224, y: 550 },
    ]
    for (const point of points) app.dispatch({ type: 'editor', command: { type: 'add-point', point: streetPoint(point) } })
    app.dispatch({ type: 'set-drift-rules', seconds: 38, laps: 3 })
    app.dispatch({ type: 'editor', command: { type: 'clear' } })
    expect(app.snapshot().driftEditor?.issue).toBeTruthy()
    app.dispatch({ type: 'editor', command: { type: 'undo' } })
    expect(app.snapshot().driftEditor?.issue).toBeUndefined()
    app.dispatch({ type: 'test-drive-editor' })
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(race.snapshot().setup?.driftTrial?.read()).toMatchObject({ limitTicks: 2280, course: { closed: true, laps: 3 } })
    app.dispatch({ type: 'exit-editor-test-drive' })
    app.dispatch({ type: 'go-home' })
    app.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(app.snapshot().overlay).toEqual({ type: 'drift-save', copy: false })
    app.dispatch({ type: 'save-drift-course', name: 'Harbor Loop', copy: false })
    expect(app.snapshot().mode).toBe('home')
    expect(courses.list('driver')).toMatchObject([{ name: 'Harbor Loop', layout: { points, laps: 3, seconds: 38 } }])
    expect(courseStorage.set).toHaveBeenCalledTimes(1)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('keeps the private draft on dirty-exit cancel and restores the ordinary editor on discard', () => {
    const { app, trackStore, courseStorage } = fixture()
    const original = app.snapshot().currentTrack
    const originalEditor = app.snapshot().editor
    app.dispatch({ type: 'open-track-name', purpose: 'create' })
    app.dispatch(draw('point-to-point'))
    app.dispatch({ type: 'editor', command: { type: 'add-point', point: streetPoint({ x: 160, y: 900 }) } })
    app.dispatch({ type: 'go-home' })
    expect(app.snapshot().overlay).toEqual({ type: 'editor-exit' })
    app.dispatch({ type: 'resolve-editor-exit', choice: 'cancel' })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, driftEditor: { source: 'edit' } })
    app.dispatch({ type: 'go-home' })
    app.dispatch({ type: 'resolve-editor-exit', choice: 'discard' })
    expect(app.snapshot()).toMatchObject({ mode: 'home', currentTrack: original, editor: originalEditor,
      overlay: { type: 'none' } })
    expect(courseStorage.set).not.toHaveBeenCalled()
    expect(trackStore.save).not.toHaveBeenCalled()
  })

  it.each([false, 'guest'] as const)('saves an expanded course for one player and restores the artwork (%s)', account => {
    const { app, courses, trackStore, switchAccount, ordinary } = fixture(account)
    app.dispatch(createDrift)
    app.dispatch(draw('point-to-point'))
    for (const x of [-700, 700]) app.dispatch({ type: 'editor', command: { type: 'add-point', point: streetPoint({ x, y: 444 }) } })
    app.dispatch({ type: 'editor', command: { type: 'expand', factor: 2 } })
    expect(app.snapshot().editorUi.cameraRequest?.action).toBe('fit')
    app.dispatch({ type: 'open-editor-menu' })
    app.dispatch({ type: 'editor', command: { type: 'set-environment', environmentId: 'desert' } })
    app.dispatch({ type: 'close-overlay' })
    const prop = { kind: 'desert-cactus', x: -1200, y: 700 } as const
    app.dispatch({ type: 'editor', command: { type: 'add-scenery-prop', prop } })
    app.dispatch({ type: 'save-current-track' })
    app.dispatch({ type: 'save-drift-course', name: 'Player course', copy: false })
    const saved = requireFixture(courses.list('driver')[0])
    expect(saved.layout).toMatchObject({ points: [{ x: -1400 }, { x: 1400 }], environmentId: 'desert', scenery: [prop] })
    app.dispatch({ type: 'go-home' })
    expect(app.snapshot().mode).toBe('home')
    app.dispatch(editLibrary)
    app.dispatch({ type: 'choose-drift-course', id: saved.id })
    expect(app.snapshot().editor).toMatchObject({ scenery: [prop], environmentId: 'desert' })
    switchAccount({ ...ordinary, userId: 'other-driver' })
    app.dispatch({ type: 'save-current-track' })
    expect(app.snapshot().mode).toBe('home')
    expect(courses.list('other-driver')).toHaveLength(0)
    expect(trackStore.save).not.toHaveBeenCalled()
  })

  it.each(['sign-out', 'epoch'] as const)('blocks a stale course draft after %s', change => {
      const { app, courses, setAccount, nextEpoch } = fixture(false)
      app.dispatch(createDrift)
      app.dispatch(draw('circuit'))
      if (change === 'sign-out') setAccount(undefined)
      else nextEpoch()
      app.dispatch(draw('circuit'))
      expect(app.snapshot().mode).not.toBe('editor')
      app.dispatch({ type: 'save-drift-course', name: 'Stale course', copy: false })
      expect(courses.list('driver')).toEqual([])
  })

  it('does not enter private Drift editing from an active ordinary editor', () => {
    const { app } = fixture()
    app.dispatch({ type: 'open-editor' })
    app.dispatch(createDrift)
    const before = app.snapshot()
    app.dispatch(draw('circuit'))
    expect(app.snapshot()).toEqual(before)
  })
})

describe('Solo Drift lifecycle', () => {
  const soloCourse = { id: 'solo-sprint', name: 'Solo sprint', layout: sprint, revision: 0 }

  async function enterSolo(app: AppController, courses: BrowserDriftCourseRepository) {
    const course = courses.save('driver', soloCourse)
    app.dispatch(raceLibrary)
    expect(app.snapshot().driftLibrary).toEqual({ courses: [course] })
    app.dispatch({ type: 'choose-drift-course', id: soloCourse.id })
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', source: 'race', solo: true, layout: sprint })
    app.dispatch({ type: 'start-drift', layout: circuit, car: 'blue' })
    await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true }))
  }

  it('keeps a Solo preset read-only until the driver chooses to edit it', () => {
    const { app, courseStorage } = fixture()
    app.dispatch(raceLibrary)
    app.dispatch({ type: 'new-drift-course', route: 'circuit' })
    const selected = app.snapshot().overlay
    expect(selected).toEqual({ type: 'drift', source: 'race', layout: circuit, solo: true })
    app.dispatch({ type: 'save-drift-course', name: 'Unwanted copy', copy: true })
    expect(app.snapshot().overlay).toBe(selected)
    app.dispatch({ type: 'edit-drift-course', car: 'green' })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, editor: { routeKind: 'circuit' },
      driftEditor: { source: 'race', car: 'green', seconds: circuit.seconds, laps: circuit.laps } })
    expect(courseStorage.set).not.toHaveBeenCalled()
  })

  it('finishes a saved Solo course, retries the selected layout and car, then prepares it', async () => {
    const { app, race, courses, writes, ghosts } = fixture(true, manualPreferences)
    await enterSolo(app, courses)
    expect(race.snapshot().setup).toMatchObject({ car: 'blue', editorTestDrive: true })
    expect(race.snapshot().setup?.driftTrial?.read()).toMatchObject({ limitTicks: sprint.seconds * 60 })
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs)

    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'drift', solo: true, layout: sprint,
      car: 'blue', result: { finished: true, score: 1130, bestSlide: expect.any(Number),
        elapsed: expect.any(Number), scoringSeconds: expect.any(Number) } } })
    const finishedOverlay = app.snapshot().overlay
    if (finishedOverlay.type !== 'drift') throw new Error('Expected Solo Drift result')
    expect(finishedOverlay.result?.elapsed).toBeGreaterThan(0)
    expect(finishedOverlay.result?.elapsed).toBeLessThan(sprint.seconds)
    expect(finishedOverlay.result?.scoringSeconds).toBeGreaterThan(0)

    app.dispatch({ type: 'start-drift', layout: circuit, car: 'green' })
    await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true }))
    expect(race.snapshot().setup?.car).toBe('blue')
    expect(race.snapshot().setup?.driftTrial?.read()).toMatchObject({ limitTicks: sprint.seconds * 60 })
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', result: { score: 1130 } })
    app.dispatch({ type: 'prepare-drift' })
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'drift', solo: true, layout: sprint, car: 'blue' } })
    const prepared = app.snapshot().overlay
    if (prepared.type === 'drift') expect(prepared.result).toBeUndefined()
    expect(ghosts.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('returns a scored DNF with timing and keeps pause then quit in Solo preparation', async () => {
    const driftBests = driftBestStore()
    const { app, race, courses, writes, ghosts } = fixture(true, manualPreferences, undefined, driftBests)
    await enterSolo(app, courses)
    const trial = requireFixture(race.snapshot().setup?.driftTrial)
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, driftSprintInputs.slice(0, 2))
    const frameLimit = Math.ceil(sprint.seconds / 0.25)
    for (let frame = 0; frame < frameLimit && app.snapshot().mode === 'race'; frame++)
      race.advance(0.25, { ...input, throttle: 0 })

    expect(trial.read().status).toBe('dnf')
    expect(trial.read().score.banked).toBeGreaterThan(0)
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'drift', solo: true, layout: sprint,
      car: 'blue', result: { finished: false, score: expect.any(Number), bestSlide: expect.any(Number),
        elapsed: expect.any(Number), scoringSeconds: expect.any(Number) } } })
    const dnfOverlay = app.snapshot().overlay
    if (dnfOverlay.type !== 'drift') throw new Error('Expected a Drift timeout')
    expect(driftBests.record).not.toHaveBeenCalled()
    expect(dnfOverlay.result?.score).toBe(trial.read().score.banked)
    expect(dnfOverlay.result?.elapsed).toBeCloseTo(sprint.seconds, 6)
    expect(ghosts.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()

    app.dispatch({ type: 'start-drift', layout: circuit, car: 'green' })
    await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true }))
    app.dispatch({ type: 'pause-race' })
    const pausedTick = race.snapshot().state?.tick
    race.advance(1, input)
    expect(race.snapshot().state?.tick).toBe(pausedTick)
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot()).toMatchObject({ mode: 'home', paused: false,
      overlay: { type: 'drift', solo: true, layout: sprint, car: 'blue' } })
    const pausedExitOverlay = app.snapshot().overlay
    if (pausedExitOverlay.type === 'drift') expect(pausedExitOverlay.result).toBeUndefined()
    expect(race.snapshot().state).toBeNull()
  })

  it('finishes a valid two-point sprint and opens private editor mode from Solo', async () => {
    const driftBests = driftBestStore()
    const { app, race, courses, writes } = fixture(true, manualPreferences, undefined, driftBests)
    const shortSprint = { ...sprint, seconds: 10, points: sprint.points.slice(0, 2) }
    courses.save('driver', { ...soloCourse, layout: shortSprint })
    app.dispatch(raceLibrary)
    app.dispatch({ type: 'choose-drift-course', id: soloCourse.id })
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true, layout: shortSprint })
    app.dispatch({ type: 'start-drift', layout: circuit, car: 'blue' })
    await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', editorTestDrive: true }))
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    replay(race, [[300, 0, 0]])
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'drift', solo: true,
      result: { finished: true, score: 0, newBest: true } } })
    expect(driftBests.record).toHaveBeenCalledOnce()
    app.dispatch({ type: 'edit-drift-course', car: 'blue' })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' },
      editor: { points: street(shortSprint.points), routeKind: 'point-to-point' },
      driftEditor: { source: 'race', car: 'blue', seconds: 10, laps: 1 } })
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('opens purpose-edit picks in real editor mode, and ends an owner run on owner loss', async () => {
    const { app, courses, writes } = fixture()
    const stored = courses.save('driver', soloCourse)
    app.dispatch(editLibrary)
    app.dispatch({ type: 'choose-drift-course', id: soloCourse.id })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' },
      editor: { points: street(sprint.points), routeKind: 'point-to-point' }, driftEditor: { source: 'edit', course: stored } })
    app.dispatch(editLibrary)
    expect(app.snapshot().overlay).toMatchObject({ type: 'track-library', purpose: 'edit' })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, driftEditor: { source: 'edit' } })
    app.dispatch({ type: 'go-home' })
    expect(app.snapshot()).toMatchObject({ mode: 'home', currentTrack: originalTrack, overlay: { type: 'none' } })

    app.dispatch(editLibrary)
    app.dispatch(createDrift)
    app.dispatch({ type: 'draw-drift-course', route: 'point-to-point' })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, editor: { points: [], routeKind: 'point-to-point' },
      driftEditor: { source: 'edit' } })

    const driftBests = driftBestStore()
    const second = fixture(true, preferences, undefined, driftBests)
    await enterSolo(second.app, second.courses)
    second.setAccount(undefined)
    second.race.advance(0.05, input)
    expect(second.app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
    expect(second.race.snapshot().state).toBeNull()
    expect(driftBests.record).not.toHaveBeenCalled()
    for (const write of [...writes, ...second.writes]) expect(write).not.toHaveBeenCalled()
  })
})
