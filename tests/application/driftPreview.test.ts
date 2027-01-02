import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { handleAndroidBack } from '@/application/androidBackNavigation'
import { AppController } from '@/application/appController'
import type { AppCommand } from '@/application/appState'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { Preferences, TrackStore } from '@/application/ports/storage'
import type { DriftBestStore } from '@/application/ports/driftBestStore'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import type { RaceSession } from '@/application/race/raceSession'
import { asTrackId, type Track } from '@/domain/model'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { DEFAULT_DRIFT_BUILD, DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { resolveDriftCalibration } from '@/domain/race/driftCalibration'
import { circuit, sprint, street } from '@/domain/race/driftLayouts'
import { stepDriftRun } from '@/domain/race/driftRun'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { BrowserDriftBestRepository } from '@/infrastructure/storage/driftBestRepository'
import { driftSprintInputs, type DriftSegment } from '../fixtures/driftInputs'
import { requireFixture } from '../fixtures/requireFixture'
import { createNearbyPair, hostRaceRoom, joinWaitingGuests, waitForStaging } from '../fixtures/scenarioNearby'
import { waitForUpdate } from '../fixtures/waitForUpdate'
import { layoutFromRoad, matchesDriftLayout, trackFromDriftLayout } from '@/domain/track/driftTrack'
import { memoryStorage } from '../fixtures/scenarioMemoryStorage'
import { createEditorPreviewRace, previewAccount } from '../fixtures/scenarioEditorPreview'

import { createSoloDriftClient, type SoloDriftClient } from '@/application/progression/soloDriftTransport'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'

const originalTrack = createStarterTrack(asTrackId('before-drift'), 1)
const preferences: Preferences = { car: 'red', difficulty: 'hard', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }
const manualPreferences: Preferences = { ...preferences, pedalMode: 'manual' }
const input = { steering: 0, throttle: 1, braking: false }
const openDrift = { type: 'open-drift' } satisfies AppCommand
const raceLibrary = { type: 'open-track-library', purpose: 'race' } satisfies AppCommand
const createDrift = { type: 'open-track-name', purpose: 'create' } satisfies AppCommand
const startDrift = { type: 'start-drift', layout: sprint, car: 'blue' } satisfies AppCommand

function fixture(owner: boolean | 'guest' = true, saved: Preferences = preferences, nearby?: NearbyRace,
  driftBests?: DriftBestStore, soloDrift?: SoloDriftClient) {
  const ordinary = previewAccount(owner === 'guest' ? 'guest' : 'registered')
  let account: CloudAccount | undefined = owner === true ? { ...ordinary, ownerPremium: true } : ordinary
  let epoch = 1
  const accountResponse = vi.fn(async () => requireFixture(account))
  const cloud = {
    ...(soloDrift ? { soloDrift } : {}),
    snapshot: () => account, accountEpoch: () => epoch,
    signIn: accountResponse, refresh: accountResponse, initialize: accountResponse,
    claim: accountResponse, equipOutfit: accountResponse, paint: accountResponse, signOut: vi.fn(async () => undefined),
    startCareerRace: vi.fn(), finishCareerRace: vi.fn(), recordActivity: vi.fn(),
  } satisfies CloudProgressPort
  const tracks = new Map([[originalTrack.id, originalTrack]])
  const legacyDriftIds = new Set<ReturnType<typeof asTrackId>>()
  const trackStore = {
    list: () => [...tracks.values()], find: id => tracks.get(id),
    save: vi.fn(track => { tracks.set(track.id, track); legacyDriftIds.delete(track.id); return true }),
    remove: vi.fn(id => tracks.delete(id)),
    isLegacyDrift: vi.fn(id => legacyDriftIds.has(id)),
  } satisfies TrackStore
  const proofValues = new Map<string, import('@/domain/race/driftPublicationProof').DriftPublicationProof>()
  const proofKey = (userId: string, trackId: string) => `${userId}:${trackId}`
  const driftProofs = {
    load: vi.fn((userId, track) => proofValues.get(proofKey(userId, track.id))),
    save: vi.fn((userId, track, proof) => { proofValues.set(proofKey(userId, track.id), proof) }),
    remove: vi.fn((userId, trackId) => { proofValues.delete(proofKey(userId, trackId)) }),
  }
  const pending = new Map<string, string>()
  const storage = {
    get: (key: string) => pending.get(key) ?? null,
    set: vi.fn((key: string, value: string) => { pending.set(key, value); return true }),
    remove: vi.fn((key: string) => pending.delete(key)),
  }
  const lastRaceStore = { save: vi.fn(() => true), load: () => null }
  const preferencesStore = { load: () => saved, save: vi.fn(() => true) }
  const { race, geometry, scores, ghosts, drivingTicks, flushDrivingTime, handleFeedback } = createEditorPreviewRace()
  let courseId = 0
  const app = new AppController({ geometry, trackStore, scoreStore: scores, raceSession: race, cloudProgress: cloud, nearby,
    driftProofs, ...(driftBests ? { driftBests } : {}),
    cloudActivityQueue: new CloudActivityQueue(storage), careerDiagnosticStorage: storage, isOnline: () => true,
    preferencesStore, lastRaceStore, createTrackId: () => asTrackId(`drift-course-${++courseId}`), now: () => 1000 })
  app.setCloudForeground(false)
  onTestFinished(() => app.destroy())
  const writes = [trackStore.save, trackStore.remove, scores.record, scores.removeTrack, ghosts.record, ghosts.removeTrack,
    driftProofs.save, driftProofs.remove, drivingTicks, flushDrivingTime, preferencesStore.save,
    lastRaceStore.save, cloud.startCareerRace, cloud.finishCareerRace, cloud.recordActivity, storage.set, storage.remove]
  return { app, race, handleFeedback, pending, writes, ghosts, preferencesStore, trackStore, tracks, driftProofs, legacyDriftIds,
    nextEpoch: () => { epoch++ },
    setAccount: (next: CloudAccount | undefined) => { account = next },
    switchAccount: (next: CloudAccount) => { account = next; epoch++ }, ordinary }
}

function driftBestStore() {
  const repository = new BrowserDriftBestRepository(memoryStorage())
  return { load: vi.fn(repository.load.bind(repository)), record: vi.fn(repository.record.bind(repository)),
    recordGhost: vi.fn(repository.recordGhost.bind(repository)), loadGhost: vi.fn(repository.loadGhost.bind(repository)) }
}

async function launch(app: AppController): Promise<void> {
  app.dispatch(openDrift)
  expect(app.snapshot().overlay).toEqual({ type: 'drift' })
  app.dispatch(startDrift)
  await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', previewOrigin: 'editor', overlay: { type: 'none' } }))
}

async function startPreset(app: AppController): Promise<void> {
  app.dispatch(raceLibrary)
  app.dispatch({ type: 'new-drift-course', route: 'point-to-point' })
  expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true, layout: sprint })
  app.dispatch(startDrift)
  await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', previewOrigin: 'solo-drift',
    overlay: { type: 'none' } }))
}

function replay(race: RaceSession, segments: readonly DriftSegment[]): void {
  for (const [duration, steering, brakeTicks] of segments) {
    for (let tick = 0; tick < duration; tick++) {
      race.advance(RACE_TICK_SECONDS, { ...input, steering, braking: tick < brakeTicks })
    }
  }
}

function driveDriftSprint(race: RaceSession): void {
  race.advance(requireFixture(race.snapshot().state).countdown, input)
  replay(race, driftSprintInputs)
}

function streetPoint(point: { readonly x: number; readonly y: number }) {
  return requireFixture(street([point])[0])
}

function seedSavedDrift(
  tracks: Map<Track['id'], Track>,
  layout = sprint,
  id = asTrackId(`saved-drift-${layout.routeKind}`),
): Track {
  const track = { ...trackFromDriftLayout(layout, 'Saved Drift'), id, origin: 'local' as const }
  tracks.set(id, track)
  return track
}

async function launchSavedSolo(app: AppController, track: Track, car: 'blue' | 'red' | 'green' | 'yellow' = 'blue') {
  app.dispatch(raceLibrary)
  app.dispatch({ type: 'select-track-for-race', id: track.id })
  const overlay = app.snapshot().overlay
  if (overlay.type !== 'drift' || !overlay.layout) throw new Error('Saved Drift course did not open.')
  app.dispatch({ type: 'start-drift', layout: overlay.layout, car })
  await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', previewOrigin: 'solo-drift' }))
}

async function launchSavedEditor(app: AppController, track: Track): Promise<void> {
  app.dispatch({ type: 'open-track-library', purpose: 'edit' })
  app.dispatch({ type: 'select-track-for-edit', id: track.id })
  app.dispatch({ type: 'select-editor-test-car', car: 'blue' })
  const snapshot = app.snapshot()
  if (snapshot.editor.drift) expect(matchesDriftLayout(track, layoutFromRoad(snapshot.editor, snapshot.editor.drift))).toBe(true)
  app.dispatch({ type: 'test-drive-editor' })
  await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', previewOrigin: 'editor' }))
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
    setAccount(undefined)
    app.dispatch(raceLibrary)
    app.dispatch({ type: 'new-drift-course', route: 'point-to-point' })
    expect(app.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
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

  it('pauses and resumes the same Solo Drift run with Android Back', async () => {
    const { app, race } = fixture()
    await startPreset(app)
    race.advance((race.snapshot().state?.countdown ?? 0) + 0.2, input)
    const { runId, state, setup } = race.snapshot()
    const back = () => handleAndroidBack(app.snapshot(), command => app.dispatch(command))
    expect(back()).toBe(true)
    expect(app.snapshot().overlay.type).toBe('pause')
    race.advance(0.25, input)
    expect(race.snapshot().state?.tick).toBe(state?.tick)
    expect(back()).toBe(true)
    expect(app.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
    expect(race.snapshot().runId).toBe(runId)
    expect(race.snapshot().setup?.driftTrial).toBe(setup?.driftTrial)
    race.advance(0.1, input)
    expect(race.snapshot().state?.tick).toBeGreaterThan(state?.tick ?? 0)
  })

  it('re-authorizes Solo Drift after a lost start and finishes only with the restarted ticket', async () => {
    const restartedRaceId = '00000000-0000-4000-8000-000000000002'
    const build = { ...DEFAULT_DRIFT_BUILD, braking: 4 }
    const restartResponse = Promise.resolve(restartedRaceId)
    const client: SoloDriftClient = {
      start: vi.fn<SoloDriftClient['start']>().mockRejectedValueOnce(new Error('Lost start response')).mockReturnValueOnce(restartResponse),
      finish: vi.fn<SoloDriftClient['finish']>(async () => ({ raceId: restartedRaceId, course: driftMasteryCourse(sprint), car: 'blue',
        score: 1130, stars: 1, newStars: 0, xp: 0 })),
    }
    const { app, race } = fixture(true, { ...manualPreferences, driftBuilds: { ...DEFAULT_DRIFT_BUILDS, blue: build } },
      undefined, driftBestStore(), client)
    await startPreset(app)
    await vi.waitFor(() => expect(client.start).toHaveBeenCalledOnce())
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'restart-race' })
    await vi.waitFor(() => expect(client.start).toHaveBeenCalledTimes(2))
    const authorizedStart = expect.objectContaining({
      layout: { routeKind: sprint.routeKind, laps: sprint.laps, seconds: sprint.seconds,
        points: sprint.points.map(({ x, y }) => ({ x, y })) },
      car: 'blue', build,
    })
    expect(client.start).toHaveBeenNthCalledWith(1, authorizedStart, expect.any(AbortSignal))
    expect(client.start).toHaveBeenNthCalledWith(2, authorizedStart, expect.any(AbortSignal))
    await restartResponse
    driveDriftSprint(race)
    await vi.waitFor(() => expect(client.finish).toHaveBeenCalledOnce())
    expect(client.finish).toHaveBeenCalledWith(expect.objectContaining({
      raceId: restartedRaceId, proof: expect.objectContaining({ car: 'blue', build }),
    }))
    await vi.waitFor(() => expect(app.snapshot().overlay).toMatchObject({
      result: { finished: true, score: 1130, verification: { kind: 'confirmed', receipt: { raceId: restartedRaceId } } },
    }))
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
    driveDriftSprint(race)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', result: { finished: true, score: 1130 } })
    expect(saved).toEqual(before)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('returns the banked points from a valid finish and starts a fresh run on retry', async () => {
    const { app, race, handleFeedback, writes } = fixture(true, manualPreferences)
    await launch(app)
    driveDriftSprint(race)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', result: { finished: true, score: 1130 } })
    expect(handleFeedback).toHaveBeenCalledWith({ type: 'drift-qualified' })
    expect(handleFeedback).toHaveBeenCalledWith({ type: 'drift-multiplier' })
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

describe('Solo Drift presentation', () => {
  it.each(['thunderstorm', 'snowstorm'] as const)('keeps %s and night through tuning, appearance, finish and retry without changing the score', async weather => {
    const bests = driftBestStore()
    const { app, race, writes } = fixture(true, manualPreferences, undefined, bests)
    app.dispatch(raceLibrary)
    app.dispatch({ type: 'new-drift-course', route: 'point-to-point' })
    app.dispatch({ type: 'set-drift-lighting', car: 'red', lighting: 'night' })
    app.dispatch({ type: 'set-drift-weather', car: 'blue', weather })
    const selection = { type: 'drift', solo: true, layout: sprint, car: 'blue', lighting: 'night', weather }
    expect(app.snapshot().overlay).toMatchObject(selection)
    app.dispatch({ type: 'tune-drift', car: 'blue' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'drift', editor: selection })
    app.dispatch({ type: 'close-overlay' })
    app.dispatch({ type: 'appearance-drift', car: 'blue' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'drift', restoreTab: 'paint', editor: selection })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toMatchObject(selection)

    app.dispatch(startDrift)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(race.snapshot().setup).toMatchObject({ car: 'blue', lighting: 'night', weather })
    driveDriftSprint(race)
    expect(app.snapshot().overlay).toMatchObject({ ...selection, result: { finished: true, score: 1130 } })
    const target = requireFixture(bests.record.mock.calls[0]?.[1])
    app.dispatch(startDrift)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(race.snapshot().setup).toMatchObject({ car: 'blue', lighting: 'night', weather })
    driveDriftSprint(race)

    app.dispatch({ type: 'prepare-drift' })
    app.dispatch({ type: 'set-drift-lighting', car: 'blue', lighting: 'day' })
    app.dispatch({ type: 'set-drift-weather', car: 'blue', weather: 'clear' })
    expect(app.snapshot().overlay).toMatchObject({ ...selection, lighting: 'day', weather: 'clear', bests: { blue: { score: 1130 } } })
    app.dispatch(startDrift)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    driveDriftSprint(race)
    expect(bests.record.mock.calls.map(call => call[1])).toEqual([target, target, target])
    expect(app.snapshot().overlay).toMatchObject({ ...selection, lighting: 'day', weather: 'clear',
      result: { finished: true, score: 1130 } })
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('does not apply Solo presentation commands outside setup or write preferences', () => {
    const { app, preferencesStore } = fixture()
    const lighting = { type: 'set-drift-lighting', car: 'blue', lighting: 'night' } as const
    const weather = { type: 'set-drift-weather', car: 'blue', weather: 'snowstorm' } as const
    app.dispatch(lighting)
    app.dispatch(weather)
    app.dispatch({ type: 'appearance-drift', car: 'blue' })
    expect(app.snapshot().overlay.type).toBe('none')
    app.dispatch(openDrift)
    app.dispatch(lighting)
    app.dispatch(weather)
    app.dispatch({ type: 'appearance-drift', car: 'blue' })
    expect(app.snapshot().overlay).toEqual({ type: 'drift' })
    expect(preferencesStore.save).not.toHaveBeenCalled()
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

  it('checks the Solo tape, retains it during a temporary failure and publishes the verified receipt on retry', async () => {
    const raceId = '00000000-0000-4000-8000-000000000000'
    const course = driftMasteryCourse(sprint)
    const receipt = { raceId, course, score: 1130, car: 'blue', stars: 1, newStars: 1, xp: 250 }
    const pendingKey = 'trackforge-solo-drift-pending-v1:driver'
    const calls: string[] = []
    const client = createSoloDriftClient(async (path, init, decode) => {
      calls.push(path)
      const body = JSON.parse(String(init.body))
      expect(body.layout.points[0]).toEqual({ x: sprint.points[0]?.x, y: sprint.points[0]?.y })
      if (path === 'driver-drift-start') return decode(Response.json({ raceId }), 'driver')
      expect(body).toMatchObject({ raceId, proof: { car: 'blue', version: 1 } })
      expect(body.proof.controls.length).toBeGreaterThan(1)
      expect(pending.has(pendingKey)).toBe(true)
      if (calls.length === 2) throw new Error('Lost response')
      return decode(Response.json(receipt), 'driver')
    })
    const { app, race, pending } = fixture('guest', manualPreferences, undefined, driftBestStore(), client)
    await startPreset(app)
    driveDriftSprint(race)
    await vi.waitFor(() => expect(app.snapshot().overlay).toMatchObject({
      result: { newBest: true, verification: { kind: 'pending', raceId, retrying: true } },
    }))
    expect(pending.has(pendingKey)).toBe(true)
    app.setCloudForeground(true)
    await vi.waitFor(() => expect(app.snapshot().overlay).toMatchObject({
      result: { verification: { kind: 'confirmed', receipt } },
    }), { timeout: 2000 })
    expect(pending.has(pendingKey)).toBe(false)
    expect(calls).toEqual(['driver-drift-start', 'driver-drift-finish', 'driver-drift-finish'])
  })

  it('does not submit a Solo run across a sign-in boundary', async () => {
    const client = { start: vi.fn(async () => '00000000-0000-4000-8000-000000000000'), finish: vi.fn() }
    const { app, race, nextEpoch, pending } = fixture(false, manualPreferences, undefined, driftBestStore(), client)
    await startPreset(app)
    expect(client.start).toHaveBeenCalledOnce()
    nextEpoch()
    driveDriftSprint(race)
    expect(client.finish).not.toHaveBeenCalled()
    expect(pending.size).toBe(0)
  })

  it('records the 1130 finish as a local best and loads it again on retry', async () => {
    const driftBests = driftBestStore()
    const { app, race, writes, ghosts } = fixture(true, manualPreferences, undefined, driftBests)
    await startPreset(app)
    driveDriftSprint(race)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true,
      result: { finished: true, score: 1130, newBest: true }, bests: { blue: { score: 1130 } } })
    expect(driftBests.recordGhost).toHaveBeenCalledWith('driver', driftMasteryCourse(sprint),
      expect.objectContaining({ car: 'blue', score: 1130 }))
    const target = requireFixture(driftBests.record.mock.calls[0]?.[1])
    expect(driftBests.record).toHaveBeenCalledExactlyOnceWith('driver', target,
      expect.objectContaining({ score: 1130 }))

    app.dispatch(startDrift)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    race.advance(requireFixture(race.snapshot().state).countdown, input)
    expect(race.snapshot().setup?.soloDriftGhost?.previous).toMatchObject({ score: 1130, car: 'blue' })
    expect(race.snapshot().ghost).toBeTruthy()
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
    driveDriftSprint(race)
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

  it('lets a guest save Drift tuning for the lobby car and return to the same connected room', async () => {
    const { host, guest } = createNearbyPair()
    onTestFinished(() => host.destroy())
    const { app, race, preferencesStore } = fixture('guest', preferences, guest)
    app.dispatch({ type: 'open-nearby' })
    await hostRaceRoom(host, { track: trackFromDriftLayout(circuit, 'Drift'), laps: circuit.laps, lighting: 'day', car: 'blue' })
    await joinWaitingGuests([guest])
    host.start()
    await waitForUpdate(() => expect(guest.snapshot().phase).toBe('lobby'))
    guest.selectLobbyCar('green')
    await waitForUpdate(() => expect(guest.snapshot().unlockPending).toBe(false))
    const room = guest.snapshot().room
    app.dispatch({ type: 'open-garage', returnTo: 'nearby' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'nearby', car: 'green', nearbyDrift: true })
    expect(guest.snapshot()).toMatchObject({ phase: 'lobby', room, localCar: 'green' })
    app.dispatch(save)
    expect(preferencesStore.save).toHaveBeenCalledExactlyOnceWith({ ...preferences, driftBuilds: save.driftBuilds })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toEqual({ type: 'nearby' })
    expect(guest.snapshot()).toMatchObject({ phase: 'lobby', room, localCar: 'green', localReady: false })
    app.dispatch({ type: 'open-garage', returnTo: 'nearby', restoreTab: 'paint' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', car: 'green', restoreTab: 'paint', nearbyDrift: true })
    app.dispatch({ type: 'close-overlay' })
    guest.setLobbyReady(true)
    host.setLobbyReady(true)
    await waitForStaging(host, guest)
    expect(race.snapshot().setup?.driftTrial?.read().calibration).toEqual(resolveDriftCalibration('green', build))
    expect(race.snapshot().setup?.playerTuning).toBeUndefined()
  })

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


describe('unified Drift tracks', () => {
  it('saves a Drift draft through the normal track store with route rules intact', () => {
    const { app, trackStore, tracks } = fixture()
    app.dispatch(createDrift)
    app.dispatch({ type: 'draw-drift-course', route: 'point-to-point' })
    const points = [
      { x: 100, y: 100 }, { x: 700, y: 100 }, { x: 700, y: 600 }, { x: 100, y: 600 },
    ]
    for (const point of points) app.dispatch({ type: 'editor', command: { type: 'add-point', point: streetPoint(point) } })
    app.dispatch({ type: 'editor', command: { type: 'set-drift-rules', seconds: 38, laps: 1 } })
    app.dispatch({ type: 'save-current-track' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'track-name', purpose: 'first-save' })
    app.dispatch({ type: 'save-new-track', name: 'Custom Drift road', tags: [] })
    const saved = tracks.get(requireFixture(app.snapshot().currentTrack).id)
    expect(saved).toMatchObject({ name: 'Custom Drift road', routeKind: 'point-to-point', drift: { seconds: 38, laps: 1 } })
    expect(trackStore.save).toHaveBeenCalledOnce()
    expect(app.snapshot().overlay).toEqual({ type: 'none' })
  })

  it('persists a route edit through the same editor history and canonical track record', () => {
    const { app, tracks, trackStore } = fixture()
    const id = asTrackId('canonical-drift')
    const track = { ...trackFromDriftLayout(circuit, 'Loop'), id, origin: 'local' as const }
    tracks.set(id, track)
    app.dispatch({ type: 'open-track-library', purpose: 'edit' })
    app.dispatch({ type: 'select-track-for-edit', id })
    expect(app.snapshot().currentTrack?.id).toBe(id)
    const before = app.snapshot().editor
    app.dispatch({ type: 'editor', command: { type: 'set-drift-rules', seconds: 52, laps: 3 } })
    expect(app.snapshot().editor.drift).toEqual({ seconds: 52, laps: 3 })
    app.dispatch({ type: 'editor', command: { type: 'undo' } })
    expect(app.snapshot().editor.drift).toEqual(before.drift)
    app.dispatch({ type: 'editor', command: { type: 'redo' } })
    expect(app.snapshot().editor.drift).toEqual({ seconds: 52, laps: 3 })
    app.dispatch({ type: 'save-current-track' })
    expect(trackStore.save).toHaveBeenCalled()
  })

  it('drops an owner epoch change before a Drift draft can be saved', () => {
    const { app, tracks, trackStore, nextEpoch } = fixture()
    app.dispatch(createDrift)
    app.dispatch({ type: 'draw-drift-course', route: 'point-to-point' })
    const draftId = requireFixture(app.snapshot().currentTrack).id
    nextEpoch()
    app.dispatch({ type: 'save-new-track', name: 'Stale Drift road', tags: [] })
    expect(tracks.has(draftId)).toBe(false)
    expect(trackStore.save).not.toHaveBeenCalled()
    expect(app.snapshot().mode).toBe('home')
  })

  it('records publication evidence after a saved editor test drive finishes', async () => {
    const { app, race, tracks, driftProofs } = fixture(true, manualPreferences)
    const track = seedSavedDrift(tracks)
    await launchSavedEditor(app, track)
    driveDriftSprint(race)
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot().mode).toBe('editor')
    expect(driftProofs.save).toHaveBeenCalledOnce()
    expect(app.driftProof(track)).toMatchObject({ version: 1, car: 'blue', controls: expect.any(Array) })
  })

  it('records Solo evidence and reloads the personal best after reopening the saved course', async () => {
    const bests = driftBestStore()
    const { app, race, tracks, driftProofs } = fixture(false, manualPreferences, undefined, bests)
    const track = seedSavedDrift(tracks)
    await launchSavedSolo(app, track)
    driveDriftSprint(race)
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', solo: true,
      result: { finished: true, score: 1130, newBest: true }, bests: { blue: { score: 1130 } } })
    expect(driftProofs.save).toHaveBeenCalledOnce()
    expect(app.driftProof(track)).toMatchObject({ version: 1, car: 'blue', controls: expect.any(Array) })

    app.dispatch({ type: 'close-overlay' })
    app.dispatch({ type: 'select-track-for-race', id: track.id })
    expect(app.snapshot().overlay).toMatchObject({ type: 'drift', course: { id: track.id }, bests: { blue: { score: 1130 } } })
  })

  it('does not record evidence for unsaved editor changes or a DNF', async () => {
    const { app, race, tracks, driftProofs, writes } = fixture()
    const track = seedSavedDrift(tracks)
    app.dispatch({ type: 'open-track-library', purpose: 'edit' })
    app.dispatch({ type: 'select-track-for-edit', id: track.id })
    app.dispatch({ type: 'editor', command: { type: 'set-drift-rules', seconds: 26, laps: 1 } })
    app.dispatch({ type: 'test-drive-editor' })
    await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', previewOrigin: 'editor' }))
    driveDriftSprint(race)
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot().mode).toBe('editor')
    expect(driftProofs.save).not.toHaveBeenCalled()
    expect(app.driftProof(track)).toBeUndefined()
    for (const write of writes) expect(write).not.toHaveBeenCalled()

    const dnfFixture = fixture()
    const second = seedSavedDrift(dnfFixture.tracks, sprint, asTrackId('dnf-saved-drift'))
    await launchSavedSolo(dnfFixture.app, second)
    dnfFixture.race.advance(requireFixture(dnfFixture.race.snapshot().state).countdown, input)
    replay(dnfFixture.race, driftSprintInputs.slice(0, 2))
    const limit = Math.ceil(sprint.seconds / 0.25)
    for (let frame = 0; frame < limit && dnfFixture.app.snapshot().mode === 'race'; frame++) {
      dnfFixture.race.advance(0.25, { ...input, throttle: 0 })
    }
    expect(dnfFixture.app.snapshot().overlay).toMatchObject({ type: 'drift', result: { finished: false } })
    expect(dnfFixture.driftProofs.save).not.toHaveBeenCalled()
  })

  it.each([
    ['driver', 'other-driver'],
    ['other-driver', 'driver'],
  ])('rejects evidence after active owner changes from %s to %s', async (initialId, nextId) => {
    const { app, race, tracks, driftProofs, ordinary, switchAccount } = fixture(false)
    const initial = initialId === ordinary.userId ? ordinary : { ...ordinary, userId: initialId }
    if (initial !== ordinary) switchAccount(initial)
    const track = seedSavedDrift(tracks, sprint, asTrackId(`owner-drift-${initialId}`))
    await launchSavedSolo(app, track)
    switchAccount({ ...ordinary, userId: nextId })
    race.advance(0.05, input)
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
    expect(race.snapshot().state).toBeNull()
    expect(driftProofs.save).not.toHaveBeenCalled()
  })

  it('restores the selected car, editor rules, controls and history after leaving a test drive', async () => {
    const { app, race, tracks } = fixture()
    const track = seedSavedDrift(tracks, circuit, asTrackId('editor-return-drift'))
    app.dispatch({ type: 'open-track-library', purpose: 'edit' })
    app.dispatch({ type: 'select-track-for-edit', id: track.id })
    app.dispatch({ type: 'select-editor-test-car', car: 'green' })
    app.dispatch({ type: 'editor', command: { type: 'set-drift-rules', seconds: 60, laps: 4 } })
    const before = app.snapshot()
    app.dispatch({ type: 'test-drive-editor' })
    await vi.waitFor(() => expect(app.snapshot()).toMatchObject({ mode: 'race', previewOrigin: 'editor' }))
    expect(app.snapshot().editorUi.testCar).toBe('green')
    expect(app.snapshot().driftEditor).toMatchObject({ seconds: 60, laps: 4 })
    expect(race.snapshot().setup).toMatchObject({ car: 'green', editorTestDrive: true })
    expect(race.snapshot().state?.vehicles).toMatchObject([{ player: true, car: 'green' }])
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot()).toMatchObject({ mode: 'editor', editor: before.editor,
      driftEditor: { seconds: 60, laps: 4 }, editorUi: { testCar: 'green' } })
  })

  it('requires an explicit save before sharing a legacy Drift course from Workshop or the editor', () => {
    const { app, tracks, trackStore, legacyDriftIds } = fixture()
    const track = seedSavedDrift(tracks)
    legacyDriftIds.add(track.id)
    app.dispatch({ type: 'open-track-library', purpose: 'edit' })
    app.dispatch({ type: 'open-track-share', track })
    expect(app.snapshot()).toMatchObject({ overlay: { type: 'track-library' }, notice: expect.stringContaining('before sharing') })
    app.dispatch({ type: 'select-track-for-edit', id: track.id })
    app.dispatch({ type: 'open-editor-menu' })
    app.dispatch({ type: 'open-track-share', track })
    expect(app.snapshot().overlay.type).toBe('editor-menu')
    expect(trackStore.save).not.toHaveBeenCalled()
    app.dispatch({ type: 'save-current-track' })
    app.dispatch({ type: 'open-editor-menu' })
    app.dispatch({ type: 'open-track-share', track: requireFixture(app.snapshot().currentTrack) })
    expect(app.snapshot().overlay.type).toBe('track-share')
  })

  it('requires an explicit save to capture evidence from a legacy Drift record', async () => {
    const { app, race, tracks, trackStore, driftProofs, legacyDriftIds } = fixture(true, manualPreferences)
    const track = seedSavedDrift(tracks, sprint, asTrackId('legacy-drift'))
    legacyDriftIds.add(track.id)
    await launchSavedEditor(app, track)
    driveDriftSprint(race)
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot().mode).toBe('editor')
    expect(driftProofs.save).not.toHaveBeenCalled()

    app.dispatch({ type: 'save-current-track' })
    expect(trackStore.save).toHaveBeenCalledOnce()
    expect(trackStore.isLegacyDrift(track.id)).toBe(false)
    await launchSavedEditor(app, requireFixture(tracks.get(track.id)))
    driveDriftSprint(race)
    app.dispatch({ type: 'exit-editor-test-drive' })
    expect(app.snapshot().mode).toBe('editor')
    expect(driftProofs.save).toHaveBeenCalledOnce()
  })
})
