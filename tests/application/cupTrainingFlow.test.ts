import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { deferred } from '../fixtures/deferred'
import { AppController } from '@/application/appController'
import type { AppCommand } from '@/application/appState'
import type { Preferences } from '@/application/ports/storage'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import { personalHash, type CloudAccount, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { createCup } from '@/application/race/circuitCup'
import { RaceSession } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { newQuestLedger } from '@/domain/progression/quests'
import { CUP_RANKING, SOLO_CUP_DIFFICULTY, weeklyCup, type CupRankResponse } from '@/domain/race/cupLeaderboard'
import { circuit, driftTrack } from '@/domain/race/driftLayouts'
import { LINEUP_CUP_SCORING, MIXED_CUP_SCORING } from '@/domain/race/mixedCup'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { DEFAULT_DRIFT_BUILD, DEFAULT_DRIFT_BUILDS, type DriftBuild } from '@/domain/race/driftBuild'
import type { RaceState } from '@/domain/race/raceState'
import { createPlayerTuning, type PlayerTuning } from '@/domain/race/playerTuning'
import { TUNED_CUP_SCORING, TUNED_CUP_TUNING_REVISION, VERIFIED_CUP_SCORING, type VerifiedCupScoring, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { RALLY_FINALE } from '@/domain/track/officialCircuits'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { expectDriftTuning, expectRaceTuning, garageBuilds } from '../fixtures/garageTuningContract'

const now = Date.UTC(2026, 11, 14)
const week = now / 86_400_000
const id = `official-event-${'a'.repeat(64)}`
const revision = 'b'.repeat(64)
const stage = freezeCupCourse(RALLY_FINALE, id)
const roundSettings = [{ laps: 1, lighting: 'night', weather: 'snowstorm' }] as const
const configuration: WeeklyCupConfiguration = {
  schemaVersion: 1, source: 'published', revision,
  snapshot: { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING, trackIds: [id],
    roundSettings },
}
const drift = freezeCupCourse(driftTrack(circuit), `official-event-${'c'.repeat(64)}`)
const mixedConfiguration: WeeklyCupConfiguration = { ...configuration, snapshot: { ...configuration.snapshot,
  scoring: MIXED_CUP_SCORING, trackIds: [id, drift.id],
  roundSettings: [...roundSettings, { laps: 2, lighting: 'day', weather: 'clear' }],
  calibration: { raceMicros: 12_000_000, driftPoints: 500, driftSeconds: 12 },
} }
const lineupConfiguration: WeeklyCupConfiguration = { ...configuration, snapshot: { ...configuration.snapshot,
  scoring: LINEUP_CUP_SCORING, trackIds: [id, drift.id],
  roundSettings: [...roundSettings, { laps: 2, lighting: 'day', weather: 'clear' }],
  calibration: { rounds: [{ kind: 'race', raceMicros: 12_000_000 }, { kind: 'drift', driftPoints: 500, driftSeconds: 12 }] },
} }
const train = { type: 'train-cup-round', week, revision, roundIndex: 0 } satisfies AppCommand
const original = createStarterTrack(asTrackId('player-home'), 1)
const prefs: Preferences = {
  car: 'red', difficulty: 'easy', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
}
const modified: Preferences = {
  ...prefs, playerBuilds: { ...garageBuilds, [configuration.snapshot.car]: garageBuilds.green },
  driftBuilds: { ...DEFAULT_DRIFT_BUILDS, [configuration.snapshot.car]: { ...DEFAULT_DRIFT_BUILD, power: 8, braking: 2 } },
}
const input = { steering: 0, throttle: 1, braking: false }

function finishSecondTick(state: RaceState, time: () => number) {
  const advanced = { ...state, tick: state.tick + 1 }
  if (advanced.tick < 2) return { state: advanced, events: [] }
  const finishedAt = time()
  return { state: { ...advanced, phase: 'finished' as const, vehicles: advanced.vehicles.map(vehicle =>
    vehicle.player ? { ...vehicle, finishedAt } : vehicle) }, events: [] }
}

interface TrainingOptions {
  clock?: () => number
  rank?: Promise<CupRankResponse>
  coursesReady?: Promise<void>
  legacy?: boolean
  tuned?: boolean
  mixed?: boolean
  lineup?: WeeklyCupConfiguration
  finishTimes?: readonly number[]
  preferences?: Preferences
}

async function fixture(options: TrainingOptions = {}) {
  let epoch = 1
  const account: CloudAccount = {
    userId: 'driver', accountKind: 'registered', progress: {
      driverProgress: { totalXp: 0, mastery: {} }, ledger: newQuestLedger(now),
      equippedOutfits: {}, ownedOutfits: [], revision: 1, legacyImported: true,
    },
  }
  const accountMutation = vi.fn(async () => account)
  const officialAttempt = vi.fn<NonNullable<CloudProgressPort['officialCupAttempt']>>()
  const rivalRound = vi.fn<NonNullable<CloudProgressPort['verifiedCupLeaderRound']>>()
    .mockResolvedValue({ rival: 'leader', leader: null })
  const cupRank = vi.fn<NonNullable<CloudProgressPort['cupRank']>>()
  if (options.rank !== undefined) cupRank.mockReturnValue(options.rank)
  const cloud: CloudProgressPort = {
    ...(options.rank !== undefined && { cupRank }),
    snapshot: () => account, accountEpoch: () => epoch,
    signIn: accountMutation, refresh: accountMutation, initialize: accountMutation,
    equipOutfit: accountMutation, claim: accountMutation, paint: accountMutation, signOut: vi.fn(async () => undefined),
    startCareerRace: vi.fn(), finishCareerRace: vi.fn(), recordActivity: vi.fn(),
    officialCupAttempt: officialAttempt, cupPractice: vi.fn(), verifiedCupLeaderRound: rivalRound, weeklyLeaderGhost: vi.fn(),
    issueRankedRace: vi.fn(), submitRankedRace: vi.fn(), publishCupResult: vi.fn(), claimWeeklyCupReward: vi.fn(),
    weeklyCupConfiguration: vi.fn(async () => options.lineup ?? (options.mixed ? mixedConfiguration : options.legacy
      ? { ...configuration, snapshot: { ...weeklyCup(week), trackIds: [id], roundSettings } }
      : options.tuned ? { ...configuration, snapshot: { ...configuration.snapshot, scoring: TUNED_CUP_SCORING } } : configuration)),
    weeklyCupCourse: vi.fn(async (_week, _revision, trackId) => {
      await options.coursesReady
      const selected = trackId === drift.id ? drift : stage
      const content = JSON.stringify(selected)
      return { trackId: selected.id, content, contentDigest: await personalHash(content) }
    }),
  }
  const progress = { checkpoint: createCup('blue', 'normal'), bestPlacement: 2 }
  const cupStore = { load: () => progress, save: vi.fn(() => true) }
  const scores = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghost = { load: vi.fn(() => null), record: vi.fn(() => true) }
  const trackStore = { list: () => [original], find: (id: typeof original.id) => id === original.id ? original : undefined,
    save: vi.fn(() => true), remove: vi.fn(() => true) }
  const storageWrite = vi.fn(() => true)
  const activity = new CloudActivityQueue({ get: () => null, set: storageWrite, remove: storageWrite })
  const lastRaceStore = { save: vi.fn(() => true), load: () => null }
  const preferencesStore = { load: () => options.preferences ?? prefs, save: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const geometry = new TrackGeometryService()
  let runIndex = 0
  const race = new RaceSession({ geometry, scoreStore: scores, ghostStore: ghost, drivingTicks, flushDrivingTime,
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    random: { next: () => 0.5 }, step: state => finishSecondTick(state, () => options.finishTimes?.[runIndex++] ?? 1) })
  const proof = vi.spyOn(race, 'startProofCapture')
  const start = vi.spyOn(race, 'start')
  const restart = vi.spyOn(race, 'restart')
  const app = new AppController({ cloudProgress: cloud, cloudActivityQueue: activity, geometry, trackStore, scoreStore: scores,
    raceSession: race, cupStore, lastRaceStore, preferencesStore, now: options.clock ?? (() => now) })
  onTestFinished(() => app.destroy())
  app.setCloudForeground(false)
  app.dispatch({ type: 'open-cup' })
  await vi.waitFor(() => expect(app.snapshot().weeklyCupMenu?.status).toBe('ready'))
  const courseStatus = options.coursesReady !== undefined ? 'loading' : undefined
  await vi.waitFor(() => expect(app.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready', courseStatus }))
  const writes = [accountMutation, cloud.startCareerRace, cloud.finishCareerRace, cloud.recordActivity,
    cloud.officialCupAttempt, cloud.cupPractice, cloud.weeklyLeaderGhost,
    cloud.issueRankedRace, cloud.submitRankedRace, cloud.publishCupResult, cloud.claimWeeklyCupReward,
    cupStore.save, scores.record, ghost.load, ghost.record, trackStore.save, storageWrite, lastRaceStore.save,
    preferencesStore.save, proof, drivingTicks, flushDrivingTime]
  return { app, race, start, restart, rivalRound, progress, writes, cupStore, preferencesStore, officialAttempt, cupRank,
    changeEpoch: () => { epoch += 1 } }
}

it.each(['current', 'new session', 'expired'] as const)('checks a late rank on return from training (%s)', async scenario => {
  let time = now
  const rank = deferred<CupRankResponse>()
  const { app, cupRank, changeEpoch } = await fixture({ clock: () => time, rank: rank.promise, legacy: true })
  expect(app.snapshot().weeklyCupMenu).toMatchObject({ rank: 'loading' })
  app.dispatch(train)
  const racing = app.snapshot()
  expect(racing.mode).toBe('race')
  rank.resolve({ ranking: CUP_RANKING, rank: 7 })
  await rank.promise
  expect(app.snapshot()).toBe(racing)
  if (scenario === 'new session') changeEpoch()
  if (scenario === 'expired') time = configuration.snapshot.endsAt
  app.dispatch({ type: 'go-home' })
  expect(app.snapshot().mode).toBe('home')
  if (scenario === 'new session') expect(app.snapshot().weeklyCupMenu).toBeUndefined()
  else if (scenario === 'expired') expect(app.snapshot().weeklyCupMenu).toEqual({ status: 'loading', week: week + 7 })
  else expect(app.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready', rank: 7 })
  expect(cupRank).toHaveBeenCalledOnce()
})

it('trains a single Drift in the first slot with its frozen conditions, timer and no rival', async () => {
  const lineup: WeeklyCupConfiguration = { ...configuration, snapshot: { ...configuration.snapshot,
    scoring: LINEUP_CUP_SCORING, trackIds: [drift.id], roundSettings: [{ laps: 2, lighting: 'night', weather: 'snowstorm' }],
    calibration: { rounds: [{ kind: 'drift', driftPoints: 750, driftSeconds: 25 }] },
  } }
  const { app, race, rivalRound, officialAttempt } = await fixture({ lineup, preferences: modified })
  app.dispatch(train)
  expect(race.snapshot().setup).toMatchObject({ laps: 2, lighting: 'night', weather: 'snowstorm' })
  expectDriftTuning(race.snapshot(), lineup.snapshot.car, DEFAULT_DRIFT_BUILD)
  expect(race.snapshot().setup?.driftTrial?.read()).toMatchObject({ status: 'driving', limitTicks: 1500 })
  expect(rivalRound).not.toHaveBeenCalled()
  expect(officialAttempt).not.toHaveBeenCalled()
})

it('trains the exact stock Drift round with a fresh timer on retry and never opens an official attempt', async () => {
  const { app, race, writes, rivalRound } = await fixture({ mixed: true, preferences: modified })
  await vi.waitFor(() => expect(app.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready',
    courses: [expect.objectContaining({ id }), expect.objectContaining({ id: drift.id })] }))
  app.dispatch({ ...train, roundIndex: 1 })
  const initial = race.snapshot()
  expect(initial.setup).toMatchObject({ car: mixedConfiguration.snapshot.car, laps: 2, cupTraining: true, mixedCup: true })
  expectDriftTuning(initial, mixedConfiguration.snapshot.car, DEFAULT_DRIFT_BUILD)
  expect(initial.setup?.driftTrial?.read()).toMatchObject({ status: 'driving', limitTicks: 720 })
  const stopped = { ...input, throttle: 0 }
  race.advance(4, stopped)
  race.resetPlayer()
  expect(race.snapshot().playerRecovered).toBe(false)
  for (let frame = 0; frame < 60 && !race.snapshot().result; frame += 1) race.advance(0.25, stopped)
  expect(race.snapshot().result).toMatchObject({ outcome: 'timeout', practiceOnly: true })
  expect(app.snapshot().overlay.type).toBe('results')
  app.dispatch({ type: 'restart-race' })
  expect(race.snapshot().runId).not.toBe(initial.runId)
  expect(race.snapshot().setup?.driftTrial?.read()).toMatchObject({ status: 'driving', limitTicks: 720, ticks: 0, score: { banked: 0 } })
  app.dispatch({ type: 'go-home' })
  expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'cup' }, currentTrack: original })
  expect(rivalRound).not.toHaveBeenCalled()
  for (const write of writes) expect(write).not.toHaveBeenCalled()
})

describe('weekly Cup Garage', () => {
  it('returns to Prepare with the selected rival and saved build, then backs out without spending a start', async () => {
    const { app, officialAttempt, start } = await fixture({ tuned: true })
    const car = configuration.snapshot.car
    const saved = { ...DEFAULT_PLAYER_BUILDS[car], speed: 7, acceleration: 3 }
    app.dispatch({ type: 'cup-navigate', view: 'weekly' })
    const weekly = app.snapshot().overlay
    app.dispatch({ type: 'review-verified-cup', week, revision, attemptId: null, rival: { kind: 'leader' }, rivalName: 'World leader' })
    const choice = { rival: { kind: 'personal' } as const, rivalName: 'Personal best' }
    app.dispatch({ type: 'open-garage', returnTo: 'cup', choice })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', car, tunedCup: true })
    app.dispatch({ type: 'save-player-builds', car, builds: { ...DEFAULT_PLAYER_BUILDS, [car]: saved } })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().preferences.playerBuilds?.[car]).toEqual(saved)
    expect(app.snapshot().overlay).toMatchObject({ type: 'cup', view: 'weekly', preparation: { week, revision, ...choice } })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toEqual(weekly)
    expect(officialAttempt).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  const cups = {
    legacy: { name: 'legacy', options: { legacy: true }, canSave: true },
    [VERIFIED_CUP_SCORING]: { name: 'verified stock', options: {}, canSave: false },
    [TUNED_CUP_SCORING]: { name: 'tuned', options: { tuned: true }, canSave: true },
    [MIXED_CUP_SCORING]: { name: 'mixed', options: { mixed: true }, canSave: false },
    [LINEUP_CUP_SCORING]: { name: 'lineup', options: { lineup: lineupConfiguration }, canSave: false },
  } satisfies Record<VerifiedCupScoring | 'legacy', { name: string; options: TrainingOptions; canSave: boolean }>

  it.each(Object.values(cups))('enforces the fixed-car Garage contract for $name Cups', async ({ options, canSave }) => {
    const { app, start, cupStore, preferencesStore, officialAttempt } = await fixture(options)
    app.dispatch({ type: 'cup-navigate', view: 'weekly' })
    const before = app.snapshot()
    const car = configuration.snapshot.car
    app.dispatch({ type: 'open-garage', returnTo: 'cup' })
    expect(app.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'cup', car,
      ...('tuned' in options ? { tunedCup: true } : 'legacy' in options ? {} : { stockCup: true }) })
    const otherCar = car === 'red' ? 'blue' : 'red'

    app.dispatch({ type: 'save-player-builds', car: otherCar, builds: DEFAULT_PLAYER_BUILDS })
    expect(preferencesStore.save).not.toHaveBeenCalled()

    const driftBuild: DriftBuild = { ...DEFAULT_DRIFT_BUILD, power: 6, braking: 4 }
    app.dispatch({ type: 'save-player-builds', car, builds: DEFAULT_PLAYER_BUILDS,
      driftBuilds: { ...DEFAULT_DRIFT_BUILDS, [car]: driftBuild } })
    expect(preferencesStore.save).not.toHaveBeenCalled()

    const featuredBuild = { ...DEFAULT_PLAYER_BUILDS[car], speed: 7, acceleration: 3 }
    const unrelatedBuild = { ...DEFAULT_PLAYER_BUILDS[otherCar], speed: 7, acceleration: 3 }
    app.dispatch({ type: 'save-player-builds', car,
      builds: { ...DEFAULT_PLAYER_BUILDS, [car]: featuredBuild, [otherCar]: unrelatedBuild } })
    expect(preferencesStore.save).toHaveBeenCalledTimes(canSave ? 1 : 0)
    expect(app.snapshot().preferences.playerBuilds?.[car]).toEqual(canSave ? featuredBuild : undefined)
    expect(app.snapshot().preferences.playerBuilds?.[otherCar]).toEqual(canSave ? DEFAULT_PLAYER_BUILDS[otherCar] : undefined)

    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toEqual(before.overlay)
    expect(app.snapshot().cupProgress).toBe(before.cupProgress)
    if (!canSave) expect(app.snapshot().preferences).toEqual(before.preferences)
    expect(cupStore.save).not.toHaveBeenCalled()
    expect(officialAttempt).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })
})

describe('published Cup round training', () => {
  it('compares measured finishes across Garage saves and retries, scoped to the profile', async () => {
    const { app, race, officialAttempt, changeEpoch } = await fixture({ tuned: true, finishTimes: [4, 3.5, 3.25, 4.25] })
    const car = configuration.snapshot.car
    const previous = DEFAULT_PLAYER_BUILDS[car]
    const current = { ...previous, speed: 7, braking: 3 }
    officialAttempt.mockResolvedValue({ protocol: 1, attempt: null })
    app.dispatch({ type: 'cup-navigate', view: 'weekly' })
    const finishTraining = async () => {
      app.dispatch(train)
      await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
      race.advance(4, input)
      return app.snapshot().overlay
    }
    const save = (builds: NonNullable<Preferences['playerBuilds']>) => {
      app.dispatch({ type: 'open-garage', returnTo: 'cup' })
      app.dispatch({ type: 'save-player-builds', car, builds })
      app.dispatch({ type: 'close-overlay' })
    }

    expect(await finishTraining()).toEqual({ type: 'results' })
    expectRaceTuning(race.snapshot(), car, createPlayerTuning({ revision: TUNED_CUP_TUNING_REVISION, allocation: previous }))
    app.dispatch({ type: 'go-home' })
    save({ ...DEFAULT_PLAYER_BUILDS, [car]: current })
    expect(await finishTraining()).toEqual({ type: 'results', trainingSetupComparison: {
      current, previous, previousTime: 4, timeDelta: -0.5,
    } })
    expectRaceTuning(race.snapshot(), car, createPlayerTuning({ revision: TUNED_CUP_TUNING_REVISION, allocation: current }))

    app.dispatch({ type: 'restart-race' })
    race.advance(4, input)
    expectRaceTuning(race.snapshot(), car, createPlayerTuning({ revision: TUNED_CUP_TUNING_REVISION, allocation: current }))
    expect(app.snapshot().overlay).toEqual({ type: 'results', trainingSetupComparison: {
      current, previous, previousTime: 4, timeDelta: -0.75,
    } })

    app.dispatch({ type: 'go-home' })
    save(DEFAULT_PLAYER_BUILDS)
    changeEpoch()
    app.dispatch({ type: 'cup-refresh-weekly' })
    await vi.waitFor(() => expect(app.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready', courseStatus: undefined }))
    expect(await finishTraining()).toEqual({ type: 'results' })
  })

  it.each([false, true])('uses the featured saved or frozen build without opening a run (active=%s)', async active => {
    const { app, race, officialAttempt, preferencesStore, rivalRound } = await fixture({ tuned: true })
    const car = configuration.snapshot.car
    const saved = { ...DEFAULT_PLAYER_BUILDS[car], speed: 7, acceleration: 3 }
    const pinned = { ...DEFAULT_PLAYER_BUILDS[car], speed: 3, acceleration: 7 }
    const playerTuning = createPlayerTuning({ revision: TUNED_CUP_TUNING_REVISION, allocation: pinned })
    app.dispatch({ type: 'cup-navigate', view: 'weekly' })
    app.dispatch({ type: 'open-garage', returnTo: 'cup' })
    expect(app.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'cup', car, tunedCup: true })
    app.dispatch({ type: 'save-player-builds', car: car === 'red' ? 'blue' : 'red', builds: DEFAULT_PLAYER_BUILDS })
    expect(preferencesStore.save).not.toHaveBeenCalled()
    app.dispatch({ type: 'save-player-builds', car, builds: { ...DEFAULT_PLAYER_BUILDS, [car]: saved } })
    expect(app.snapshot().preferences.playerBuilds?.[car]).toEqual(saved)
    app.dispatch({ type: 'close-overlay' })
    officialAttempt.mockResolvedValueOnce({ protocol: 1, attempt: active ? { week, revision, attemptId: '11111111-1111-4111-8111-111111111111',
      physicsVersion: 'c'.repeat(64), status: 'issued', roundCount: 1, roundTimesMs: [], remainingSessions: 48,
      remainingStarts: 9, remainingRestarts: 5, roundRestartRequired: false, playerTuning } : null })
    const projectionId = 'd'.repeat(64)
    const content = JSON.stringify({
      version: 1, leaderboardId: projectionId, car, time: 2,
      frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 2, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }],
    })
    rivalRound.mockResolvedValueOnce({ rival: 'leader',
      leader: { projectionId, roundIndex: 0, trackId: id, revision, name: 'Racer', content } })
    app.dispatch(train)
    await vi.waitFor(() => expect(race.snapshot().setup?.cupTraining).toBe(true))
    expect(race.snapshot()).toMatchObject({ ghostOrigin: 'weekly', ghostTime: 2, setup: { weeklyGhostName: 'Racer', laps: 1 } })
    const selectedTuning: PlayerTuning = active ? playerTuning : { revision: TUNED_CUP_TUNING_REVISION, allocation: saved }
    expectRaceTuning(race.snapshot(), car, selectedTuning)
    expect(officialAttempt).toHaveBeenCalledExactlyOnceWith({ protocol: 1, action: 'read', week, revision }, expect.any(AbortSignal))
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'restart-race' })
    expectRaceTuning(race.snapshot(), car, selectedTuning)
    expect(race.snapshot()).toMatchObject({ ghostOrigin: 'weekly', ghostTime: 2, setup: { weeklyGhostName: 'Racer', laps: 1 } })
    expect(officialAttempt).toHaveBeenCalledOnce()
    expect(rivalRound).toHaveBeenCalledOnce()
  })

  it('coalesces duplicate taps and aborts a stale tuning lookup on navigation', async () => {
    const { app, race, officialAttempt, start, rivalRound } = await fixture({ tuned: true })
    let release: (value: unknown) => void = () => { throw new Error('Missing deferred fixture') }
    const response = new Promise<unknown>(resolve => { release = resolve })
    officialAttempt.mockReturnValueOnce(response)
    app.dispatch(train)
    app.dispatch(train)
    expect(officialAttempt).toHaveBeenCalledOnce()
    expect(rivalRound).toHaveBeenCalledOnce()
    const signal = officialAttempt.mock.calls[0]?.[1]
    expect(rivalRound.mock.calls[0]?.[3]).toBe(signal)
    app.dispatch({ type: 'close-overlay' })
    expect(signal?.aborted).toBe(true)
    release({ protocol: 1, attempt: null })
    await response
    expect(start).not.toHaveBeenCalled()
    expect(race.snapshot().setup).toBeNull()
  })

  it('does not substitute a saved build when the authoritative run cannot be read', async () => {
    const { app, race, officialAttempt, rivalRound } = await fixture({ tuned: true })
    officialAttempt.mockRejectedValueOnce(new Error('Run unavailable'))
    app.dispatch(train)
    await vi.waitFor(() => expect(app.snapshot().notice).toBe('Run unavailable'))
    expect(race.snapshot().setup).toBeNull()
    expect(app.snapshot().weeklyCupLoading).toBe(false)
    expect(rivalRound.mock.calls[0]?.[3]?.aborted).toBe(true)
  })

  it('runs the exact downloaded round, isolates attempts and persistence, and restores the Cup screen', async () => {
    const { app, race, restart, rivalRound, writes, progress } = await fixture({ preferences: modified })
    const before = app.snapshot()
    app.dispatch(train)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    expect(rivalRound).toHaveBeenCalledExactlyOnceWith(week, 0, undefined, expect.any(AbortSignal), { kind: 'leader' })
    expect(app.snapshot()).toMatchObject({ mode: 'race', overlay: { type: 'none' }, currentTrack: { id }, cupProgress: progress })
    expect(race.snapshot()).toMatchObject({
      track: { id, routeKind: 'point-to-point' },
      setup: { car: configuration.snapshot.car, difficulty: SOLO_CUP_DIFFICULTY, mode: 'time-trial',
        cupTraining: true, lighting: 'night', weather: 'snowstorm', laps: 1 },
      state: { vehicles: [expect.objectContaining({ player: true })] },
    })
    expectRaceTuning(race.snapshot(), configuration.snapshot.car, undefined)
    expect(race.snapshot().setup?.weeklyGhost).toBeUndefined()
    expect(race.snapshot().setup?.cupPractice).toBeUndefined()
    app.dispatch({ type: 'pause-race' })
    expect(app.snapshot().overlay.type).toBe('pause')
    app.dispatch({ type: 'start-weekly-cup', week })
    app.dispatch({ type: 'open-track-share', track: original })
    expect(app.snapshot().overlay.type).toBe('pause')
    app.dispatch({ type: 'resume-race' })
    const run = race.snapshot().runId
    race.advance(4, input)
    expect(app.snapshot().overlay.type).toBe('results')
    expect(race.snapshot().result).toMatchObject({ outcome: 'finished', practiceOnly: true, newRecord: false })
    app.dispatch({ type: 'restart-race' })
    expect(restart).toHaveBeenCalledOnce()
    expect(race.snapshot().runId).not.toBe(run)
    expect(app.snapshot().overlay.type).toBe('none')
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'go-home' })
    expect(race.snapshot().track).toBeNull()
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: before.overlay, currentTrack: before.currentTrack,
      cupProgress: before.cupProgress, editor: before.editor, preferences: before.preferences, notice: before.notice })
    expect(app.snapshot().cup).toBe(before.cup)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it.each([false, true])('keeps the selected replay on retry (fallback=%s)', async fallback => {
    const { app, race, rivalRound, writes } = await fixture()
    const projectionId = 'd'.repeat(64)
    const content = JSON.stringify({
      version: 1, leaderboardId: projectionId, car: configuration.snapshot.car, time: 2,
      frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 2, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }],
    })
    if (fallback) rivalRound.mockResolvedValueOnce({ rival: 'personal', leader: null })
    rivalRound.mockResolvedValue({ rival: fallback ? 'leader' : 'personal',
      leader: { projectionId, roundIndex: 0, trackId: id, revision, name: 'Racer', content } })
    app.dispatch({ ...train, rival: { kind: 'personal' } })
    await vi.waitFor(() => expect(race.snapshot().ghostOrigin).toBe('weekly'))
    expect(race.snapshot()).toMatchObject({ ghostTime: 2, setup: { weeklyGhostName: 'Racer', laps: 1 } })
    race.advance(4, input)
    expect(app.snapshot().overlay.type).toBe('results')
    app.dispatch({ type: 'restart-race' })
    expect(race.snapshot()).toMatchObject({ ghostOrigin: 'weekly', ghostTime: 2, setup: { weeklyGhostName: 'Racer', laps: 1 } })
    expect(rivalRound).toHaveBeenNthCalledWith(1, week, 0, undefined, expect.any(AbortSignal), { kind: 'personal' })
    expect(rivalRound).toHaveBeenCalledTimes(fallback ? 2 : 1)
    if (fallback) expect(rivalRound).toHaveBeenNthCalledWith(2, week, 0, undefined, expect.any(AbortSignal), { kind: 'leader' })
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('cancels a pending rival read when the player leaves the Cup overlay', async () => {
    const { app, race, rivalRound, start } = await fixture()
    let respond: (value: unknown) => void = () => undefined
    rivalRound.mockImplementation(() => new Promise(resolve => { respond = resolve }))
    app.dispatch(train)
    const signal = rivalRound.mock.calls[0]?.[3]
    expect(app.snapshot().weeklyCupLoading).toBe(true)
    app.dispatch({ type: 'close-overlay' })
    expect(signal?.aborted).toBe(true)
    respond({ rival: 'leader', leader: null })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(start).not.toHaveBeenCalled()
    expect(race.snapshot().track).toBeNull()
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' }, weeklyCupLoading: false })
  })

  it('rejects stale commands and an unavailable course before allowing the loaded legacy round', async () => {
    let release: () => void = () => undefined
    const coursesReady = new Promise<void>(resolve => { release = resolve })
    const { app, race, start, writes } = await fixture({ coursesReady, legacy: true })
    app.dispatch(train)
    expect(start).not.toHaveBeenCalled()
    release()
    await vi.waitFor(() => expect(app.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready', courses: [expect.objectContaining({ id })] }))
    for (const command of [
      { ...train, week: week - 7 }, { ...train, revision: 'x' }, { ...train, roundIndex: -1 },
      { ...train, roundIndex: 0.5 }, { ...train, roundIndex: 2 },
    ]) app.dispatch(command)
    expect(start).not.toHaveBeenCalled()
    app.dispatch(train)
    expect(race.snapshot().setup?.cupTraining).toBe(true)
    expectRaceTuning(race.snapshot(), configuration.snapshot.car, undefined)
    app.dispatch({ type: 'abandon-race' })
    expect(race.snapshot().track).toBeNull()
    expect(app.snapshot().overlay.type).toBe('cup')
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('ends the local run if the account epoch changes without restoring an old Cup checkpoint over live state', async () => {
    const { app, race, changeEpoch, progress, writes } = await fixture()
    app.dispatch(train)
    await vi.waitFor(() => expect(app.snapshot().mode).toBe('race'))
    changeEpoch()
    race.advance(0.05, input)
    expect(race.snapshot().track).toBeNull()
    expect(app.snapshot()).toMatchObject({ mode: 'home', cupProgress: progress,
      overlay: { type: 'cup' }, currentTrack: original, notice: 'Training ended because your profile changed.' })
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })
})
