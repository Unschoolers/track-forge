import { DRIFT_PRACTICE } from '@/application/race/driftPractice'
import { waitForUpdate } from '../fixtures/waitForUpdate'
import { requireFixture } from '../fixtures/requireFixture'
import type { LiveEventProgress } from '@/domain/progression/liveChallenge'
import { QuestService } from '@/application/progression/questService'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'
import type { PersonalSync } from '@/application/progression/personalSync'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { CloudProgressClient, personalHash, type CloudProgressPort, type CupMutationResult } from '@/application/progression/cloudProgress'
import { createPaintInventory, selectCarPaint, paintTotal } from '@/domain/progression/carPaint'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { CUP_RANKING, PODIUM_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { WeeklyCupMenuCache } from '@/application/race/weeklyCupMenuCache'
import { expectRaceTuning, garageBuilds, raceTuning } from '../fixtures/garageTuningContract'
import { DEFAULT_PLAYER_BUILDS, transferPlayerStatPoint } from '@/domain/race/playerStatAllocation'
import { courseIdentity } from '@/application/race/raceRecords'
import { raceAgainPreferences } from '@/application/race/raceSetup'
import { BrowserCupRepository } from '@/infrastructure/storage/cupRepository'
import { CURATED_CUP_TRACK_IDS, DEFAULT_CUP_TRACK_IDS, createCup, createWeeklyCup, createSoloWeeklyCup, completedCupSubmission, recordCupResult, advanceCup, CUP_CIRCUITS } from '@/application/race/circuitCup'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type {
  CupStore,
  KeyValueStore,
  Persistence,
  Preferences,
  PreferencesStore,
  ScoreStore,
  TrackStore,
} from '@/application/ports/storage'
import { AppController } from '@/application/appController'
import { EditorExitFlow } from '@/application/editor/editorExitFlow'
import { EditorSession } from '@/application/editor/editorSession'
import * as trackImport from '@/application/library/trackImport'
import { asTrackId, type CarId, type Track, type TrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { decodeTrack } from '@/domain/track/trackCodec'
import type { RaceSessionPort } from '@/application/race/raceSession'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { normalizeTerrain } from '@/domain/terrain/terrainField'
import { TERRAIN_LIMITS } from '@/domain/config'
import { NearbyRace, type NearbyStart } from '@/application/multiplayer/nearbyRace'
import { NearbyNetwork } from '../fixtures/nearbyNetwork'
import { createNearbyPair, hostRaceRoom, joinNearbyRoom, waitForStaging } from '../fixtures/scenarioNearby'
import { cupWinningStandings, finishCupRounds } from '../fixtures/scenarioCup'
import { nearbyTestSigner } from '../fixtures/nearbyRace'
import { memoryStorage } from '../fixtures/scenarioMemoryStorage'
import { nearbyTransportStub } from '../fixtures/scenarioNearbyTransport'
import { advanceToFirstRaceTick, createScenarioRace, finishPlayerAt } from '../fixtures/scenarioRaceSession'

class TrackMemory implements TrackStore {
  readonly tracks = new Map<TrackId, Track>()
  failure: string | null = null
  failureReason = () => this.failure
  save = vi.fn((track: Track): Persistence<boolean> => {
    this.tracks.set(track.id, track)
    return true
  })
  list = () => [...this.tracks.values()]
  find = (id: TrackId) => this.tracks.get(id)
  remove = (id: TrackId) => this.tracks.delete(id)
}

const preferences: Preferences = {
  car: 'blue',
  difficulty: 'normal',
  audioEnabled: true,
  hapticsEnabled: true,
  dynamicZoomEnabled: true,
}

function setup(track = createStarterTrack(asTrackId('starter'), 1), realRace = false, cupStore?: CupStore, nearby?: NearbyRace, monotonicNow?: () => number, _quests?: QuestService, cloudProgress?: CloudProgressPort, personalSync?: Pick<PersonalSync, 'enabled' | 'sync'>, isOnline?: () => boolean, options: {
  saveLastRace?: () => boolean
  createTrackId?: () => TrackId
  displayName?: string
  now?: () => number
  weeklyCupMenuStorage?: KeyValueStore
} = {}) {
  const trackStore = new TrackMemory()
  trackStore.tracks.set(track.id, track)
  const preferencesStore: PreferencesStore = {
    load: () => ({ ...preferences, ...(options.displayName ? { displayName: options.displayName } : {}) }),
    save: vi.fn(() => true),
  }
  const scoreStore: ScoreStore = {
    forTrack: vi.fn(() => []),
    record: vi.fn(() => true),
    removeTrack: vi.fn(() => true),
  }
  const raceSession: RaceSessionPort = {
    start: vi.fn(),
    restart: vi.fn(),
    abandon: vi.fn(),
    stop: vi.fn(),
    resetPlayer: vi.fn(),
    setPaused: vi.fn(),
    advance: vi.fn(),
    snapshot: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    destroy: vi.fn(),
  }
  const session = realRace ? createScenarioRace(scoreStore, {
    ...(nearby ? { nearby } : {}),
    ...(monotonicNow ? { monotonicNow } : {}),
    step: finishPlayerAt(12.5),
  }) : raceSession
  const feedback = { handle: vi.fn() }
  const controller = new AppController({
    feedback,
    ...(options.saveLastRace ? { lastRaceStore: { load: () => null, save: options.saveLastRace } } : {}),
    ...(cupStore ? { cupStore } : {}),
    ...(options.weeklyCupMenuStorage ? { weeklyCupMenuStorage: options.weeklyCupMenuStorage } : {}),
    ...(isOnline ? { isOnline } : {}),
    ...(cloudProgress ? { cloudProgress } : {}),
    ...(personalSync ? { personalSync } : {}),
    ...(nearby ? { nearby } : {}),
    trackStore,
    preferencesStore,
    scoreStore,
    raceSession: session,
    geometry: new TrackGeometryService(),
    createTrackId: options.createTrackId ?? (() => asTrackId('created')),
    now: options.now ?? (() => 500),
  })
  return {
    feedback,
    controller,
    trackStore,
    scoreStore,
    preferencesStore,
    raceSession: session,
  }
}

function setupWeeklyCup(cloud: CloudProgressPort, now: () => number, realRace = false, storage?: KeyValueStore) {
  return setup(undefined, realRace, undefined, undefined, undefined, undefined, cloud, undefined, undefined,
    { now, ...(storage && { weeklyCupMenuStorage: storage }) })
}

function memoryCupStore() {
  return new BrowserCupRepository(memoryStorage())
}

function appNearbyPair(track?: Track) {
  let clock = 100
  const now = () => clock
  const { host, guest } = createNearbyPair(undefined, now)
  const h = setup(track, true, undefined, host, now)
  const g = setup(track, true, undefined, guest, now)
  return { host, guest, h, g, advanceClock: (ms: number) => { clock += ms } }
}

async function readyAppNearbyPair(host: NearbyRace, guest: NearbyRace, car: CarId = 'red') {
  await joinNearbyRoom(guest, car)
  await waitForUpdate(() => expect(host.snapshot().canStart).toBe(true))
  host.start()
  await waitForUpdate(() => expect(guest.snapshot().phase).toBe('lobby'))
  host.setLobbyReady(true)
  guest.setLobbyReady(true)
}

async function releaseNearbyCountdown(guest: NearbyRace, ...controllers: AppController[]) {
  for (const controller of controllers) controller.dispatch({ type: 'nearby-scene-ready' })
  await waitForUpdate(() => expect(guest.snapshot().phase).toBe('racing'))
}

async function finishNearbyRound(scenario: ReturnType<typeof appNearbyPair>) {
  scenario.advanceClock(5000)
  const input = { steering: 0, throttle: 1, braking: false }
  for (const device of [scenario.h, scenario.g]) {
    device.raceSession.advance(0.05, input)
    device.raceSession.advance(0.05, input)
    expect(device.controller.snapshot().overlay.type).toBe('results')
  }
  await waitForUpdate(() => expect(scenario.host.snapshot().canRematch).toBe(true))
}

function successfulCupPublish(points: number, timeMs: number) {
  return vi.fn<NonNullable<CloudProgressPort['publishCupResult']>>().mockResolvedValue({
    entries: [], personalBest: { name: 'Player', car: 'blue', points, timeMs, mine: true },
  })
}

function setupCupPublishing(store: CupStore, userId: string, publishCupResult: NonNullable<CloudProgressPort['publishCupResult']>) {
  function unexpected(): never { throw new Error('Unexpected cloud operation during Cup publication') }
  const cloud: CloudProgressPort = {
    snapshot: () => ({ userId, progress: null }), publishCupResult,
    signIn: unexpected, refresh: unexpected, initialize: unexpected, equipOutfit: unexpected,
    claim: unexpected, paint: unexpected, signOut: unexpected,
  }
  return setup(undefined, false, store, undefined, undefined, undefined, cloud)
}

function setupMarketplace() {
  const cloud = { snapshot: () => ({ userId: 'market-owner', trackBackupsAllowed: true }), accountEpoch: () => 4 } as unknown as CloudProgressPort
  return { ...setup(undefined, false, undefined, undefined, undefined, undefined, cloud), cloud }
}

function deferTrackSave(trackStore: TrackMemory) {
  let finish: ((saved: boolean) => void) | undefined
  trackStore.save.mockImplementationOnce(track => new Promise<boolean>(resolve => {
    finish = saved => { if (saved) trackStore.tracks.set(track.id, track); resolve(saved) }
  }))
  return (saved: boolean) => {
    if (!finish) throw new Error('Expected a pending track save')
    finish(saved)
  }
}

describe('AppController', () => {
  it('opens Discover from the normal race library and returns there on Back', () => {
    const { controller } = setup()
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-library', purpose: 'race' })
    controller.dispatch({ type: 'open-track-market' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-market', returnTo: 'race-library' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    controller.dispatch({ type: 'open-track-market' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'edit' })
  })

  it('returns Test race to the Creator workshop through Options and Garage', () => {
    const { controller, raceSession } = setup()
    onTestFinished(() => controller.destroy())
    const origin = { type: 'track-library', purpose: 'edit' }
    const raceSetup = { type: 'race-setup', returnTo: origin }
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
    expect(controller.snapshot().overlay).toEqual(raceSetup)
    controller.dispatch({ type: 'open-options', returnTo: 'race-setup' })
    controller.dispatch({ type: 'open-player-name' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'options', raceSetupReturn: origin })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual(raceSetup)
    controller.dispatch({ type: 'open-garage', returnTo: 'race-setup', restoreTab: 'paint' })
    expect(controller.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'race-setup', restoreTab: 'paint', raceSetupReturn: origin })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual(raceSetup)
    controller.dispatch({ type: 'open-garage', returnTo: 'race-setup' })
    expect(controller.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'race-setup', raceSetupReturn: origin })
    controller.dispatch({ type: 'save-player-builds', car: 'blue', builds: DEFAULT_PLAYER_BUILDS })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'race-setup' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual(raceSetup)
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual(origin)
    expect(raceSession.start).not.toHaveBeenCalled()
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'open-track-library', purpose: 'race' })
    controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
    expect(controller.snapshot().overlay).toEqual({ type: 'race-setup' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
  })

  it('keeps Results tuning restricted to the car that just raced', () => {
    const { controller, raceSession, preferencesStore } = setup(undefined, true)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    controller.dispatch({ type: 'save-player-builds', car: 'red', builds: garageBuilds })
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'start-race' })
    const { car } = requireFixture(raceSession.snapshot().setup)
    expect(car).toBe('blue')
    raceSession.advance(3.7, { steering: 0, throttle: 1, braking: false })
    raceSession.advance(0.02, { steering: 0, throttle: 1, braking: false })
    controller.dispatch({ type: 'open-garage', returnTo: 'results' })
    expect(controller.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'results', car })
    const before = controller.snapshot().preferences
    expect(before.playerBuilds).toEqual(garageBuilds)
    controller.dispatch({ type: 'save-player-builds', car: 'red', builds: DEFAULT_PLAYER_BUILDS })
    expect(controller.snapshot().preferences).toBe(before)
    expect(preferencesStore.save).toHaveBeenCalledOnce()

    // A stale copy of another car in an otherwise valid save must not reset it.
    const blue = transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.blue, 'speed', 'handling')
    controller.dispatch({ type: 'save-player-builds', car, builds: { ...DEFAULT_PLAYER_BUILDS, blue } })
    const expected = { ...garageBuilds, blue }
    expect(preferencesStore.save).toHaveBeenLastCalledWith(expect.objectContaining({ playerBuilds: expected }))
    expect(controller.snapshot().preferences.playerBuilds).toEqual(expected)
  })

  it('opens tuning for the previous race and only rematches after successfully saving the updated build', () => {
    const { controller, raceSession, preferencesStore } = setup(undefined, true)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'start-race' })
    const before = requireFixture(raceSession.snapshot().setup)
    raceSession.advance(3.7, { steering: 0, throttle: 1, braking: false })
    raceSession.advance(0.02, { steering: 0, throttle: 1, braking: false })
    expect(controller.snapshot().overlay.type).toBe('results')
    controller.dispatch({ type: 'open-garage', returnTo: 'results' })
    expect(controller.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'results', car: before.car })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay.type).toBe('results')
    controller.dispatch({ type: 'open-garage', returnTo: 'results' })
    const builds = { ...DEFAULT_PLAYER_BUILDS, [before.car]: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS[before.car], 'braking', 'handling') }
    vi.mocked(preferencesStore.save).mockReturnValueOnce(false)
    controller.dispatch({ type: 'save-player-builds', builds, car: before.car })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'results', draft: builds })
    expect(raceSession.snapshot().result).not.toBeNull()
    controller.dispatch({ type: 'save-player-builds', builds, car: before.car })
    expect(controller.snapshot()).toMatchObject({ overlay: { type: 'garage', returnTo: 'results' }, preferences: { playerBuilds: builds } })
    expect(raceSession.snapshot().result).not.toBeNull()
    controller.dispatch({ type: 'garage-race-again' })
    expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' }, preferences: { playerBuilds: builds } })
    expect(raceSession.snapshot().setup).toEqual({ ...before, playerTuning: { revision: 'garage-v5', allocation: builds[before.car] } })
    expectRaceTuning(raceSession.snapshot(), before.car, raceTuning(builds[before.car]))
    expect(raceSession.snapshot().result).toBeNull()
  })

  it('swaps the completed solo race car and applies its saved build without reopening setup', () => {
    const { controller, raceSession } = setup(undefined, true)
    onTestFinished(() => controller.destroy())
    const car = controller.snapshot().preferences.car === 'red' ? 'green' : 'red'
    const builds = { ...DEFAULT_PLAYER_BUILDS, [car]: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS[car], 'braking', 'handling') }
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    controller.dispatch({ type: 'save-player-builds', builds, car })
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'start-race' })
    const before = raceSession.snapshot()
    controller.dispatch({ type: 'swap-car-and-retry', car })
    expect(raceSession.snapshot().setup).toEqual(before.setup)
    raceSession.advance(3.7, { steering: 0, throttle: 1, braking: false })
    raceSession.advance(0.02, { steering: 0, throttle: 1, braking: false })
    expect(controller.snapshot().overlay.type).toBe('results')
    controller.dispatch({ type: 'swap-car-and-retry', car })
    expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
    expect(raceSession.snapshot().track).toEqual(before.track)
    expect(raceSession.snapshot().setup).toEqual({ ...before.setup, car, playerTuning: { revision: 'garage-v5', allocation: builds[car] } })
    expectRaceTuning(raceSession.snapshot(), car, raceTuning(builds[car]))
    expect(raceSession.snapshot().result).toBeNull()
  })

  it('retunes a paused race without publishing a DNF and keeps it paused on save failure', () => {
    const { controller, raceSession, preferencesStore } = setup(undefined, true)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'start-race' })
    const before = raceSession.snapshot()
    const car = requireFixture(before.setup).car
    controller.dispatch({ type: 'open-garage', returnTo: 'pause' })
    expect(controller.snapshot().overlay.type).toBe('none')
    controller.dispatch({ type: 'pause-race' })
    controller.dispatch({ type: 'open-garage', returnTo: 'pause' })
    expect(controller.snapshot()).toMatchObject({ paused: true, overlay: { type: 'garage', returnTo: 'pause', car } })
    controller.dispatch({ type: 'resume-race' })
    controller.dispatch({ type: 'restart-race' })
    controller.dispatch({ type: 'pause-race' })
    expect(controller.snapshot().overlay.type).toBe('garage')
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot()).toMatchObject({ paused: true, overlay: { type: 'pause' } })
    expect(raceSession.snapshot().runId).toBe(before.runId)
    controller.dispatch({ type: 'open-garage', returnTo: 'pause' })
    const builds = { ...garageBuilds, [car]: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS[car], 'braking', 'handling') }
    vi.mocked(preferencesStore.save).mockReturnValueOnce(false)
    controller.dispatch({ type: 'save-player-builds', builds, car })
    controller.dispatch({ type: 'garage-race-again' })
    expect(controller.snapshot()).toMatchObject({ paused: true, overlay: { type: 'garage', draft: builds } })
    expect(raceSession.snapshot().runId).toBe(before.runId)
    controller.dispatch({ type: 'save-player-builds', builds, car })
    expect(controller.snapshot().preferences.playerBuilds).toEqual(builds)
    expect(raceSession.snapshot().setup).toEqual(before.setup)
    controller.dispatch({ type: 'garage-race-again' })
    expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
    expect(raceSession.snapshot().setup).toEqual({ ...before.setup, playerTuning: { revision: 'garage-v5', allocation: builds[car] } })
    expectRaceTuning(raceSession.snapshot(), car, raceTuning(builds[car]))
    expect(raceSession.snapshot().track).toEqual(before.track)
    expect(raceSession.snapshot().runId).not.toBe(before.runId)
    expect(raceSession.snapshot().result).toBeNull()
    expect(raceSession.snapshot().telemetry.phase).toBe('countdown')
  })

  it('creates a draft without persisting and asks for name and tags only at the first save', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    controller.dispatch({ type: 'start-track-draft' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' }, currentTrack: { id: 'created' } })
    expect(trackStore.find(asTrackId('created'))).toBeUndefined()
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'save-current-track' })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'track-name', purpose: 'first-save' })
    controller.dispatch({ type: 'save-new-track', name: 'Starter Circuit', tags: [] })
    expect(controller.snapshot().notice).toBe('That track name is already in use.')
    expect(trackStore.find(asTrackId('created'))).toBeUndefined()
    controller.dispatch({ type: 'save-new-track', name: 'Coastal Run', tags: ['drifting'] })
    expect(controller.snapshot().notice).toBe('Choose up to three supported tags.')
    expect(trackStore.find(asTrackId('created'))).toBeUndefined()
    controller.dispatch({ type: 'save-new-track', name: 'Coastal Run', tags: ['jumps', 'technical'] })
    expect(trackStore.find(asTrackId('created'))).toMatchObject({ name: 'Coastal Run', tags: ['jumps', 'technical'], trees: [{ x: 4, y: 5 }] })
    controller.dispatch({ type: 'save-current-track' })
    expect(controller.snapshot().overlay.type).toBe('none')
    expect(controller.snapshot().notice).toBe('Track saved.')
    controller.destroy()
  })

  it('resumes pending navigation after naming a new draft and discards without leaving a library row', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'start-track-draft' })
    controller.dispatch({ type: 'go-home' })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'track-name', purpose: 'first-save' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'discard' })
    expect(controller.snapshot().mode).toBe('home')
    expect(trackStore.find(asTrackId('created'))).toBeUndefined()
    controller.dispatch({ type: 'start-track-draft' })
    controller.dispatch({ type: 'go-home' })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    controller.dispatch({ type: 'save-new-track', name: 'New Circuit', tags: [] })
    expect(controller.snapshot().mode).toBe('home')
    expect(trackStore.find(asTrackId('created'))?.name).toBe('New Circuit')
    controller.destroy()
  })

  it('rejects Weekly Cup entry without a connected Wheeligans account', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 10, 30))
    const { controller, raceSession } = setup()
    try {
      controller.dispatch({ type: 'open-cup' })
      controller.dispatch({ type: 'prepare-weekly-cup', week: Date.UTC(2026, 10, 30) / 86400000 })
      expect(raceSession.start).not.toHaveBeenCalled()
      expect(controller.snapshot().notice).toContain('Connect your Wheeligans account')
    } finally { controller.destroy(); vi.useRealTimers() }
  })
  it('starts a real weekly solo race with the featured car and its garage tuning, fixed grid and no AI', async () => {
    const now = Date.UTC(2026, 10, 30)
    const cloud = { snapshot: () => ({ userId: '123', progress: null }), weeklyLeaderGhost: async () => null } as unknown as CloudProgressPort
    const { controller, raceSession } = setupWeeklyCup(cloud, () => now, true)
    try {
      controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, car: 'red', difficulty: 'hard' } })
      controller.dispatch({ type: 'open-cup' })
      const week = now / 86400000
      controller.dispatch({ type: 'start-weekly-cup', week })
      expect(controller.snapshot().mode).toBe('home')
      controller.dispatch({ type: 'prepare-weekly-cup', week })
      expect(controller.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'cup', car: 'blue', weeklyCup: { week, owner: '123' } })
      expect(controller.snapshot().cup).toBeFalsy()
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay).toEqual({ type: 'cup', view: 'weekly' })
      controller.dispatch({ type: 'prepare-weekly-cup', week })
      const builds = { ...DEFAULT_PLAYER_BUILDS, blue: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 8, acceleration: 2 }, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 8, acceleration: 2 } }
      controller.dispatch({ type: 'save-player-builds', builds, car: 'blue' })
      expect(controller.snapshot().preferences.playerBuilds?.red).toEqual(DEFAULT_PLAYER_BUILDS.red)
      controller.dispatch({ type: 'start-weekly-cup', week })
      await waitForUpdate(() => expect(controller.snapshot().cup?.solo).toBe(true))
      const race = raceSession.snapshot()
      expect(race.setup).toMatchObject({ car: 'blue', mode: 'time-trial', difficulty: 'normal', laps: 1, gridPositions: [0, 1, 2, 3], weeklyGhost: null })
      expectRaceTuning(race, 'blue', raceTuning(builds.blue))
      expect(race.state?.vehicles).toHaveLength(1)
      expect(race.state?.vehicles[0]?.player).toBe(true)
      expect(controller.snapshot().cup?.solo).toBe(true)
    } finally { controller.destroy() }
  })
  it('keeps performance customization available without exposing the offline wallet', () => {
    const save = vi.fn(() => true)
    const quests = new QuestService({ load: () => newQuestLedger(500), save })
    const { controller, preferencesStore } = setup(undefined, false, undefined, undefined, undefined, quests)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    expect(controller.snapshot().overlay.type).toBe('garage')
    controller.dispatch({ type: 'select-car-paint', car: 'blue', paint: 'violet' })
    controller.dispatch({ type: 'save-player-builds', builds: DEFAULT_PLAYER_BUILDS, car: 'red' })
    expect(preferencesStore.save).toHaveBeenCalledWith(expect.objectContaining({ playerBuilds: DEFAULT_PLAYER_BUILDS }))
    expect(controller.snapshot().overlay.type).toBe('garage')
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'open-quests' })
    expect(controller.snapshot().overlay.type).toBe('none')
    expect(controller.snapshot().quests).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
  })

  it('does not record missions or redeem rewards during offline races', () => {
    const save = vi.fn(() => true)
    const quests = new QuestService({ load: () => newQuestLedger(500), save })
    const { controller, raceSession } = setup(undefined, true, undefined, undefined, undefined, quests)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'start-race' })
    advanceToFirstRaceTick(raceSession)
    expect(controller.snapshot().overlay.type).toBe('results')
    expect(controller.snapshot().quests).toBeUndefined()
    expect(controller.snapshot().questCompletion).toBeUndefined()
    controller.dispatch({ type: 'go-home' })
    controller.dispatch({ type: 'open-quests' })
    controller.dispatch({ type: 'claim-quest', claim: { period: 'daily', periodId: 0, reward: 'finish' } })
    expect(controller.snapshot().overlay.type).toBe('none')
    expect(save).not.toHaveBeenCalled()
  })

  it('rejects a modified signed file before saving and retains the verified original', async () => {
    const { controller, trackStore } = setup()
    try {
      const original = await nearbyTestSigner()(createStarterTrack(asTrackId('shared-file'), 1))
      const changed = JSON.parse(original)
      changed.track.name = 'Modified track'
      controller.dispatch({ type: 'import-track', content: JSON.stringify(changed) })
      await waitForUpdate(() => expect(controller.snapshot().notice).toContain('Invalid track signature'))
      expect(trackStore.save).not.toHaveBeenCalled()

      controller.dispatch({ type: 'import-track', content: original })
      await waitForUpdate(() => expect(trackStore.find(asTrackId('created'))).toMatchObject({
        origin: 'imported',
        signedSource: original,
      }))
    } finally {
      controller.destroy()
    }
  })

  it('resolves native imports only after the track write commits', async () => {
    let nextId = 0
    const { controller, trackStore } = setup(undefined, false, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
      createTrackId: () => asTrackId(`native-import-${++nextId}`),
    })
    try {
      const sign = nearbyTestSigner()
      const firstContent = await sign({ ...createStarterTrack(asTrackId('native-import-one'), 1), name: 'Native Import One' })
      const secondContent = await sign({ ...createStarterTrack(asTrackId('native-import-two'), 1), name: 'Native Import Two' })
      let finishWrite: ((saved: boolean) => void) | undefined
      trackStore.save.mockImplementationOnce(track => new Promise<boolean>(resolve => {
        finishWrite = saved => {
          if (saved) trackStore.tracks.set(track.id, track)
          resolve(saved)
        }
      }))
      let completed = false
      const firstImport = controller.importIncomingTrack(firstContent).then(() => { completed = true })
      const secondImport = controller.importIncomingTrack(secondContent)

      await waitForUpdate(() => expect(trackStore.save).toHaveBeenCalledOnce())
      expect(completed).toBe(false)
      expect(trackStore.save).toHaveBeenCalledTimes(1)
      expect(controller.snapshot().notice).toBe('Saving track library…')
      finishWrite?.(true)
      await Promise.all([firstImport, secondImport])

      expect(completed).toBe(true)
      expect(trackStore.save).toHaveBeenCalledTimes(2)
      expect(trackStore.find(asTrackId('native-import-1'))).toMatchObject({ origin: 'imported', name: 'Native Import One' })
      expect(trackStore.find(asTrackId('native-import-2'))).toMatchObject({ origin: 'imported', name: 'Native Import Two' })
      expect(controller.snapshot().mode).toBe('editor')
    } finally {
      controller.destroy()
    }
  })

  it('starts ranked capture only from an enabled signed Discover revision and clears it on casual retry', async () => {
    const source = createStarterTrack(asTrackId('ranked-circuit'), 1)
    const content = await nearbyTestSigner()(source)
    const publication = { trackId: 'a'.repeat(64), revision: await personalHash(content) }
    let allowed = false
    const issueRankedRace = vi.fn(async () => ({ owner: 'market-owner', accountEpoch: 4,
      session: { ...publication, sessionId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', physicsVersion: 'c'.repeat(64),
        setup: { car: 'blue' as const, laps: 1, seed: 7 }, issuedAt: 1, expiresAt: 900001 } }))
    const submitRankedRace = vi.fn()
    const cloud = { snapshot: () => ({ userId: 'market-owner', trackBackupsAllowed: true, rankedRacingAllowed: allowed }),
      accountEpoch: () => 4, issueRankedRace, submitRankedRace } as unknown as CloudProgressPort
    const { controller, raceSession } = setup(undefined, true, undefined, undefined, undefined, undefined, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    await controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race', publication })
    expect(controller.snapshot().rankedSetupAvailable).toBe(false)
    controller.dispatch({ type: 'start-ranked-race' })
    expect(issueRankedRace).not.toHaveBeenCalled()
    controller.dispatch({ type: 'close-overlay' })
    allowed = true
    await controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race', publication })
    expect(controller.snapshot().rankedSetupAvailable).toBe(true)
    controller.dispatch({ type: 'start-ranked-race' })
    await waitForUpdate(() => expect(controller.snapshot()).toMatchObject({ mode: 'race', overlay: { type: 'none' }, rankedRun: { kind: 'running' } }))
    expect(raceSession.snapshot().setup).toMatchObject({ car: 'blue', laps: 1, mode: 'time-trial', difficulty: 'normal' })
    expect(raceSession.proofCaptureResult?.()).toEqual({ status: 'recording' })
    expect(issueRankedRace).toHaveBeenCalledOnce()
    controller.dispatch({ type: 'pause-race' })
    controller.dispatch({ type: 'open-garage', returnTo: 'pause' })
    expect(controller.snapshot().overlay.type).toBe('pause')
    controller.dispatch({ type: 'restart-race' })
    expect(controller.snapshot().rankedRun).toBeUndefined()
    expect(raceSession.proofCaptureResult?.()).toBeNull()
    expect(submitRankedRace).not.toHaveBeenCalled()
  })

  it('races a signed community circuit directly and reuses the same read-only revision', async () => {
    const { controller, trackStore } = setupMarketplace()
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    const source = { ...createStarterTrack(asTrackId('market-race-source'), 1), name: 'Community race' }
    const content = await nearbyTestSigner()(source)
    await controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'race-setup' },
      currentTrack: { id: asTrackId('created'), origin: 'imported', signedSource: content, shortCode: 'A0Z19' } })
    expect(trackStore.save).toHaveBeenCalledOnce()
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-market', returnTo: 'home' })
    await controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })
    expect(controller.snapshot()).toMatchObject({ overlay: { type: 'race-setup' }, currentTrack: { id: asTrackId('created') } })
    expect(trackStore.save).toHaveBeenCalledOnce()
  })

  it('opens a mixed-version marketplace copy with missing scenery appearance restored for the race', async () => {
    const { controller, trackStore } = setupMarketplace()
    onTestFinished(() => controller.destroy())
    const tree = { x: 200, y: 230, season: 'winter', variant: 2 } as const
    const house = { kind: 'city-house', x: 400, y: 430, facing: 'east', variant: 4, scale: 0.9 } as const
    const source: Track = {
      ...createStarterTrack(asTrackId('market-appearance'), 1),
      environmentId: 'cityscape', trees: [tree], scenery: [house, { ...house, x: 600 }],
      creatorChallenge: { car: 'blue', laps: 1, time: 5, frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 5, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
      ] },
    }
    const content = await nearbyTestSigner()(source)
    const explicitHouse = { ...house, x: 600, variant: 1, facing: 'west' } as const
    const stored: Track = {
      ...source, id: asTrackId('installed-market-copy'), name: 'Existing copy', origin: 'imported',
      signedSource: content, shortCode: 'A0Z19', raceRevision: 12, createdAt: 12, updatedAt: 20,
      trees: [{ x: tree.x, y: tree.y, season: tree.season }],
      scenery: [{ kind: house.kind, x: house.x, y: house.y, scale: house.scale }, explicitHouse],
    }
    trackStore.tracks.set(stored.id, stored)
    controller.dispatch({ type: 'open-track-market' })
    await controller.importMarketplaceTrack({ content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })

    expect(controller.snapshot().overlay.type).toBe('race-setup')
    expect(controller.snapshot().currentTrack).toEqual({ ...stored, trees: [tree], scenery: [house, explicitHouse] })
    expect(trackStore.find(stored.id)).toBe(stored)
    expect(trackStore.save).not.toHaveBeenCalled()
  })

  it('does not navigate into a community race after the marketplace closes during a save', async () => {
    const { controller, trackStore } = setupMarketplace()
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    const content = await nearbyTestSigner()(createStarterTrack(asTrackId('late-market-race'), 1))
    const saved = deferTrackSave(trackStore)
    const pending = controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })
    await waitForUpdate(() => expect(trackStore.save).toHaveBeenCalledOnce())
    controller.dispatch({ type: 'close-overlay' })
    saved(true)
    await pending
    expect(controller.snapshot().overlay).toEqual({ type: 'none' })
    expect(controller.snapshot().currentTrack?.id).not.toBe(asTrackId('created'))
  })

  it('rejects a signed but incomplete community circuit before writing it', async () => {
    const { controller, trackStore } = setupMarketplace()
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    const source = createStarterTrack(asTrackId('incomplete-market-race'), 1)
    const content = await nearbyTestSigner()({ ...source, recoveryCheckpoints: [], autoCheckpoints: false })
    await expect(controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })).rejects.toThrow('Add a checkpoint')
    expect(trackStore.save).not.toHaveBeenCalled()
    expect(controller.snapshot().overlay.type).toBe('track-market')
  })

  it('keeps Discover open on a failed race import and permits retry', async () => {
    const { controller, trackStore } = setupMarketplace()
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    const content = await nearbyTestSigner()(createStarterTrack(asTrackId('market-storage-failure'), 1))
    trackStore.save.mockReturnValueOnce(false)
    await expect(controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })).rejects.toThrow('Shared track could not be saved')
    expect(controller.snapshot().overlay.type).toBe('track-market')
    expect(trackStore.find(asTrackId('created'))).toBeUndefined()
    await controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })
    expect(controller.snapshot().overlay.type).toBe('race-setup')
    expect(trackStore.save).toHaveBeenCalledTimes(2)
  })

  it('does not launch a community race when the account changes during persistence', async () => {
    let owner = 'market-owner'
    let epoch = 4
    const cloud = { snapshot: () => ({ userId: owner, trackBackupsAllowed: true }), accountEpoch: () => epoch } as unknown as CloudProgressPort
    const { controller, trackStore } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    const content = await nearbyTestSigner()(createStarterTrack(asTrackId('market-account-change'), 1))
    const finish = deferTrackSave(trackStore)
    const pending = controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19', intent: 'race' })
    await waitForUpdate(() => expect(trackStore.save).toHaveBeenCalledOnce())
    owner = 'another-owner'
    epoch++
    finish(true)
    await pending
    expect(controller.snapshot().overlay.type).toBe('track-market')
    expect(controller.snapshot().currentTrack?.id).not.toBe(asTrackId('created'))
  })

  it('reuses a save-only marketplace copy but preserves new signed revisions separately', async () => {
    const cloud = { snapshot: () => ({ userId: 'market-owner', trackBackupsAllowed: true }), accountEpoch: () => 4 } as unknown as CloudProgressPort
    let nextId = 0
    const { controller, trackStore } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud, undefined, undefined, {
      createTrackId: () => asTrackId(`market-copy-${++nextId}`),
    })
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    const sign = nearbyTestSigner()
    const source = createStarterTrack(asTrackId('market-revisions'), 1)
    const first = await sign(source)
    const download = { content: first, owner: 'market-owner', epoch: 4, isCurrent: () => true, shortCode: 'A0Z19' }
    const finishSave = deferTrackSave(trackStore)
    const firstSave = controller.importMarketplaceTrack(download)
    await waitForUpdate(() => expect(trackStore.save).toHaveBeenCalledOnce())
    const queuedSave = controller.importMarketplaceTrack(download)
    finishSave(true)
    await Promise.all([firstSave, queuedSave])
    expect(trackStore.save).toHaveBeenCalledOnce()
    expect(controller.snapshot().overlay).toEqual({ type: 'track-market', returnTo: 'home' })
    await controller.importMarketplaceTrack({ ...download, intent: 'race' })
    expect(controller.snapshot().currentTrack?.id).toBe(asTrackId('market-copy-1'))
    expect(trackStore.save).toHaveBeenCalledOnce()
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-market', returnTo: 'home' })
    const updated = await sign({ ...source, name: 'Updated community circuit' })
    await controller.importMarketplaceTrack({ ...download, content: updated })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-market', returnTo: 'home' })
    await controller.importMarketplaceTrack({ ...download, content: updated, intent: 'race' })
    expect(controller.snapshot().currentTrack?.id).toBe(asTrackId('market-copy-2'))
    expect(trackStore.save).toHaveBeenCalledTimes(2)
    expect(trackStore.find(asTrackId('market-copy-1'))?.signedSource).toBe(first)
    expect(trackStore.find(asTrackId('market-copy-2'))?.signedSource).toBe(updated)
  })

  it('waits for marketplace persistence and rejects an account switch before the write starts', async () => {
    const { controller, trackStore, cloud } = setupMarketplace()
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-nearby' })
    controller.dispatch({ type: 'open-track-market' })
    const source = { ...createStarterTrack(asTrackId('market-source'), 1), name: 'Market Shared' }
    const content = await nearbyTestSigner()(source)
    const saved = deferTrackSave(trackStore)
    let settled = false
    let mountedView = true
    const mounted = () => mountedView
    const write = controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: mounted }).then(() => { settled = true })
    await waitForUpdate(() => expect(trackStore.save).toHaveBeenCalledOnce())
    expect(settled).toBe(false)
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'nearby' })
    mountedView = false
    saved(true)
    await write
    expect(settled).toBe(true)
    expect(trackStore.list()).toContainEqual(expect.objectContaining({ origin: 'imported', name: 'Market Shared', signedSource: content }))
    expect(controller.snapshot().tracks).not.toContainEqual(expect.objectContaining({ name: 'Market Shared' }))

    const mutableCloud = cloud as CloudProgressPort & { snapshot: () => { userId: string; trackBackupsAllowed: boolean } }
    let userId = 'market-owner'
    mountedView = true
    vi.spyOn(mutableCloud, 'snapshot').mockImplementation(() => ({ userId, trackBackupsAllowed: true }))
    const second = controller.importMarketplaceTrack({ content: content, owner: 'market-owner', epoch: 4, isCurrent: mounted })
    userId = 'another-owner'
    await expect(second).rejects.toThrow('Account or marketplace view changed')
    expect(trackStore.save).toHaveBeenCalledOnce()
  })

  it('opens Discover directly from home and returns to its actual origin', () => {
    const cloud = { snapshot: () => ({ userId: 'market-owner', trackBackupsAllowed: true }) } as unknown as CloudProgressPort
    const { controller } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-track-market' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-market', returnTo: 'home' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'none' })
    controller.dispatch({ type: 'open-nearby' })
    controller.dispatch({ type: 'open-track-market' })
    expect(controller.snapshot().overlay.type).toBe('track-market')
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'nearby' })
  })

  it('holds the shared import gate during parsing so concurrent native imports cannot overlap or lose the waiter', async () => {
    const cloud = { snapshot: () => ({ userId: 'market-owner', trackBackupsAllowed: true }), accountEpoch: () => 7 } as unknown as CloudProgressPort
    let nextId = 0
    const { controller, trackStore } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud, undefined, undefined,
      { createTrackId: () => asTrackId(`shared-import-${++nextId}`) })
    const originalParse = trackImport.parseSharedTrackImport
    const parse = vi.spyOn(trackImport, 'parseSharedTrackImport')
    try {
      controller.dispatch({ type: 'open-nearby' })
      controller.dispatch({ type: 'open-track-market' })
      const sign = nearbyTestSigner()
      const marketContent = await sign({ ...createStarterTrack(asTrackId('market-parser-source'), 1), name: 'Market Parse' })
      const nativeContent = await sign({ ...createStarterTrack(asTrackId('native-parser-source'), 1), name: 'Native Parse' })
      let finishParse!: (result: Awaited<ReturnType<typeof trackImport.parseSharedTrackImport>>) => void
      parse.mockImplementationOnce(() => new Promise(resolve => { finishParse = resolve }))
      const finishWrite = deferTrackSave(trackStore)
      let marketMounted = true
      const marketplace = controller.importMarketplaceTrack({ content: marketContent, owner: 'market-owner', epoch: 7, isCurrent: () => marketMounted })
      const native = controller.importIncomingTrack(nativeContent)
      await waitForUpdate(() => expect(parse).toHaveBeenCalledOnce())
      expect(trackStore.save).not.toHaveBeenCalled()

      finishParse(await originalParse(marketContent))
      await waitForUpdate(() => expect(trackStore.save).toHaveBeenCalledOnce())
      expect(parse).toHaveBeenCalledOnce()
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay).toEqual({ type: 'nearby' })
      marketMounted = false
      finishWrite(true)
      await marketplace
      await native
      expect(parse).toHaveBeenCalledTimes(2)
      expect(trackStore.save).toHaveBeenCalledTimes(2)
      expect(trackStore.list()).toContainEqual(expect.objectContaining({ name: 'Market Parse', origin: 'imported' }))
      expect(trackStore.list()).toContainEqual(expect.objectContaining({ name: 'Native Parse', origin: 'imported' }))
      expect(controller.snapshot().tracks).toContainEqual(expect.objectContaining({ name: 'Native Parse' }))
      expect(controller.snapshot().notice).toContain('Imported "Native Parse"')
      expect(controller.snapshot().notice).not.toContain('Imported "Market Parse"')
    } finally {
      parse.mockRestore()
      controller.destroy()
    }
  })

  it('shows safe, actionable native import failure categories', async () => {
    const { controller } = setup()
    try {
      await controller.reportIncomingTrackError('read_failed')
      expect(controller.snapshot().notice).toContain('next queued file')
      await controller.reportIncomingTrackError('too_many_files')
      expect(controller.snapshot().notice).toContain('Some were not queued')
      await controller.reportIncomingTrackError('too_large')
      expect(controller.snapshot().notice).toContain('too large to import')
      await controller.reportIncomingTrackError('invalid_encoding')
      expect(controller.snapshot().notice).toContain('invalid text encoding')
      await controller.reportIncomingTrackError('invalid_response')
      expect(controller.snapshot().notice).toContain('Try opening it again')
    } finally {
      controller.destroy()
    }
  })

  it('imports an Android track without discarding a dirty editor draft or leaving its screen', async () => {
    const { controller, trackStore } = setup()
    try {
      controller.dispatch({ type: 'open-editor' })
      controller.dispatch({ type: 'editor', command: { type: 'add-point', point: { x: 20, y: 30, surface: 'street' } } })
      const draft = controller.snapshot()
      const source = { ...createStarterTrack(asTrackId('native-import-draft'), 1), name: 'Incoming Track' }
      const content = await nearbyTestSigner()(source)

      await controller.importIncomingTrack(content)

      expect(draft.editor.points).toContainEqual(expect.objectContaining({ x: 20, y: 30 }))
      expect(controller.snapshot().mode).toBe('editor')
      expect(controller.snapshot().overlay).toEqual({ type: 'none' })
      expect(controller.snapshot().currentTrack).toBe(draft.currentTrack)
      expect(controller.snapshot().editor).toBe(draft.editor)
      expect(controller.snapshot().editor.points).toHaveLength(draft.editor.points.length)
      expect(trackStore.find(asTrackId('created'))).toMatchObject({ origin: 'imported', name: 'Incoming Track' })
      expect(controller.snapshot().tracks).toContainEqual(expect.objectContaining({ name: 'Incoming Track' }))
    } finally {
      controller.destroy()
    }
  })

  it('acknowledges Nearby sharing only after persistence commits and retains failed transfers for retry', async () => {
    const network = new NearbyNetwork()
    const source = { ...createStarterTrack(asTrackId('shared'), 1), name: 'Large circuit' }
    const host = new NearbyRace(network.endpoint('host'), () => true, undefined, nearbyTestSigner())
    const guest = new NearbyRace(network.endpoint('guest'), () => true)
    const { controller, trackStore } = setup(undefined, false, undefined, guest)
    try {
      controller.dispatch({ type: 'open-nearby' })
      host.hostShare(source)
      await waitForUpdate(() => expect(host.snapshot().phase).toBe('hosting'))
      await joinNearbyRoom(guest, 'red', 'share')
      await waitForUpdate(() => expect(guest.snapshot().phase).toBe('share-review'))
      let finish: (saved: boolean) => void = () => { throw new Error('Save was not started') }
      trackStore.save.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve }))
      controller.dispatch({ type: 'save-nearby-track' })
      controller.dispatch({ type: 'save-nearby-track' })
      expect(trackStore.save).toHaveBeenCalledTimes(1)
      expect(host.snapshot().sharedCount).toBe(0)
      expect(guest.pendingSharedTrack()).not.toBeNull()
      finish(false)
      await waitForUpdate(() => expect(controller.snapshot().notice).toContain('could not be saved'))
      expect((await guest.diagnostics()).lastFailure).toMatchObject({ source: 'save_shared_track' })
      expect(guest.snapshot().phase).toBe('share-review')
      expect(host.snapshot().sharedCount).toBe(0)
      trackStore.save.mockImplementationOnce(track => new Promise<boolean>(resolve => {
        finish = saved => {
          if (saved) trackStore.tracks.set(track.id, track)
          resolve(saved)
        }
      }))
      controller.dispatch({ type: 'save-nearby-track' })
      expect(host.snapshot().sharedCount).toBe(0)
      expect(trackStore.find(asTrackId('created'))).toBeUndefined()
      finish(true)
      await waitForUpdate(() => expect(host.snapshot().sharedCount).toBe(1))
      expect(trackStore.find(asTrackId('created'))).toMatchObject({ name: source.name, origin: 'imported' })
    } finally {
      controller.destroy()
      host.destroy()
    }
  })

  it.each(['hide', 'potato'] as const)('restores %s results or a new lobby when the round ends during leave confirmation', async mode => {
    const { host, guest, h, g, advanceClock } = appNearbyPair()
    const input = { steering: 0, throttle: 0, braking: false }
    try {
      for (const client of [h, g]) client.controller.dispatch({ type: 'open-nearby' })
      host.hostParty(mode, 'blue')
      await waitForUpdate(() => expect(host.snapshot().phase).toBe('hosting'))
      if (mode === 'hide') expect(host.setHideSeconds(30)).toBe(true)
      await readyAppNearbyPair(host, guest)
      await waitForStaging(host, guest)
      await releaseNearbyCountdown(guest, h.controller, g.controller)
      advanceClock(5000)
      for (const client of [g, h]) {
        client.raceSession.advance(.05, input)
        expect(client.raceSession.snapshot().setup?.party?.state.mode).toBe(mode)
        client.controller.dispatch({ type: 'pause-race' })
        client.controller.dispatch({ type: 'leave-nearby' })
        expect(client.controller.snapshot().overlay).toMatchObject({ confirmLeave: true, leaveReturnTo: 'pause' })
      }
      // Let transport admission settle before jumping the shared clock to the terminal frame.
      await waitForUpdate(() => expect(host.partyPose(guest.localSlot())).toBeDefined())
      advanceClock(90_000)
      g.raceSession.advance(.05, input)
      await waitForUpdate(() => expect(host.partyPose(guest.localSlot())).toBeDefined())
      h.raceSession.advance(.05, input)
      await waitForUpdate(() => expect(host.snapshot().canRematch).toBe(true))
      expect(guest.party.latest).toMatchObject({ slots: [0, 1], phase: 'finished' })
      g.raceSession.advance(.05, input)
      for (const client of [h, g]) {
        expect(client.raceSession.snapshot().result).toMatchObject({ practiceOnly: true, mode: 'nearby' })
        expect(client.controller.snapshot().overlay).toMatchObject({ type: 'nearby', confirmLeave: true })
        expect(client.scoreStore.record).not.toHaveBeenCalled()
      }
      h.controller.dispatch({ type: 'close-overlay' })
      expect(h.controller.snapshot().overlay.type).toBe('results')
      h.controller.dispatch({ type: 'nearby-race-again' })
      expect(h.controller.snapshot().overlay).toEqual({ type: 'nearby', rematch: true })
      host.start()
      await waitForUpdate(() => expect(guest.snapshot().phase).toBe('lobby'))
      g.controller.dispatch({ type: 'close-overlay' })
      for (const client of [h, g]) expect(client.controller.snapshot().overlay).toEqual({ type: 'nearby' })
    } finally {
      h.controller.destroy()
      g.controller.destroy()
    }
  })

  it('moves both clients from race results to a fresh lobby and synchronized retry', async () => {
    const track = createStarterTrack(asTrackId('starter'), 1)
    const scenario = appNearbyPair(track)
    const { host, guest, h, g } = scenario
    try {
      h.controller.dispatch({ type: 'open-nearby' })
      g.controller.dispatch({ type: 'open-nearby' })
      await hostRaceRoom(host, { track, car: 'blue', laps: 1, lighting: 'day' })
      await readyAppNearbyPair(host, guest)
      await waitForUpdate(() => {
        expect(h.controller.snapshot().overlay.type).toBe('none')
        expect(g.controller.snapshot().overlay.type).toBe('none')
        expect(host.snapshot().phase).toBe('staging')
        expect(guest.snapshot().phase).toBe('staging')
      })
      await releaseNearbyCountdown(guest, h.controller, g.controller)
      await finishNearbyRound(scenario)
      h.controller.dispatch({ type: 'nearby-race-again' })
      expect(h.controller.snapshot().overlay).toEqual({ type: 'nearby', rematch: true })
      expect(guest.snapshot().phase).toBe('racing')
      h.controller.dispatch({ type: 'close-overlay' })
      expect(h.controller.snapshot().overlay.type).toBe('results')
      expect(host.snapshot().canRematch).toBe(true)
      h.controller.dispatch({ type: 'nearby-race-again' })
      host.start()
      await waitForUpdate(() => {
        expect(h.controller.snapshot().overlay.type).toBe('nearby')
        expect(g.controller.snapshot().overlay.type).toBe('nearby')
        expect(guest.snapshot().phase).toBe('lobby')
      })
      host.selectLobbyCar('yellow')
      guest.selectLobbyCar('green')
      host.setLobbyReady(true)
      expect(h.controller.snapshot().overlay.type).toBe('nearby')
      guest.setLobbyReady(true)
      await waitForUpdate(() => {
        expect(h.controller.snapshot().overlay.type).toBe('none')
        expect(g.controller.snapshot().overlay.type).toBe('none')
        expect(h.raceSession.snapshot().setup?.car).toBe('yellow')
        expect(g.raceSession.snapshot().setup?.car).toBe('green')
      })
      expect(h.raceSession.snapshot().result).toBeNull()
      expect(g.raceSession.snapshot().result).toBeNull()
      await releaseNearbyCountdown(guest, h.controller, g.controller)
    } finally {
      h.controller.destroy()
      g.controller.destroy()
    }
  })

  it.each([false, true])('stages each player’s saved setup except in a stock Nearby Cup (Cup = %s)', async cup => {
    const track = createStarterTrack(asTrackId('starter'), 1)
    const { host, guest, h, g } = appNearbyPair(track)
    const players = [
      { ...h, allocation: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.yellow, 'handling', 'speed') },
      { ...g, allocation: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.yellow, 'braking', 'acceleration') },
    ]
    try {
      for (const { controller, allocation } of players) {
        controller.dispatch({ type: 'open-nearby' })
        controller.dispatch({ type: 'open-garage', returnTo: 'nearby' })
        controller.dispatch({ type: 'save-player-builds', car: 'yellow', builds: { ...DEFAULT_PLAYER_BUILDS, yellow: allocation } })
        controller.dispatch({ type: 'close-overlay' })
        expect(controller.snapshot().overlay).toEqual({ type: 'nearby' })
      }
      if (cup) host.hostCup([track], 'yellow', 1)
      else host.host({ track, car: 'yellow', laps: 1, lighting: 'day' })
      await waitForUpdate(() => expect(host.snapshot().phase).toBe('hosting'))
      expect(host.setMatchHostCar(true)).toBe(true)
      await joinNearbyRoom(guest, 'red')
      await waitForUpdate(() => expect(host.snapshot().canStart).toBe(true))
      host.start()
      await waitForUpdate(() => expect(guest.snapshot().phase).toBe('lobby'))
      if (cup) {
        g.controller.dispatch({ type: 'open-garage', returnTo: 'nearby', restoreTab: 'paint' })
        expect(g.controller.snapshot().overlay).toMatchObject({ type: 'garage', car: 'yellow', stockCup: true })
        g.controller.dispatch({ type: 'save-player-builds', car: 'yellow', builds: DEFAULT_PLAYER_BUILDS })
        expect(g.preferencesStore.save).toHaveBeenCalledTimes(1)
        g.controller.dispatch({ type: 'close-overlay' })
      }
      host.setLobbyReady(true)
      guest.setLobbyReady(true)
      await waitForStaging(host, guest)
      await releaseNearbyCountdown(guest, h.controller, g.controller)
      for (const { raceSession, allocation } of players) {
        const run = raceSession.snapshot()
        expect(run.setup?.mode).toBe('nearby')
        expectRaceTuning(run, 'yellow', cup ? undefined : raceTuning(allocation))
      }
    } finally {
      h.controller.destroy()
      g.controller.destroy()
    }
  })

  it('stages a Drift circuit from Host Race for both drivers and returns timeouts to the shared results', async () => {
    const track = requireFixture(DRIFT_PRACTICE[1])
    const { host, guest, h, g, advanceClock } = appNearbyPair()
    const clients = [h, g]
    try {
      for (const { controller } of clients) controller.dispatch({ type: 'open-nearby' })
      h.controller.dispatch({ type: 'open-track-library', purpose: 'nearby-host' })
      h.controller.dispatch({ type: 'select-track-for-race', id: track.id })
      await waitForUpdate(() => expect(host.snapshot().phase).toBe('hosting'))
      expect(host.setLaps(4)).toBe(false)
      host.setLighting('night')
      host.setWeather('thunderstorm')
      await readyAppNearbyPair(host, guest, 'green')
      await waitForUpdate(() => expect(guest.snapshot().phase).toBe('staging'))
      for (const { controller, raceSession } of clients) {
        const { setup, state } = raceSession.snapshot()
        expect(setup).toMatchObject({ mode: 'nearby', laps: 2, lighting: 'night', weather: 'thunderstorm' })
        expect(setup?.driftTrial?.read().course.laps).toBe(2)
        expect(state?.vehicles).toHaveLength(1)
        expect(state?.vehicles[0]?.player).toBe(true)
        controller.dispatch({ type: 'nearby-scene-ready' })
      }
      await waitForUpdate(() => expect(guest.snapshot().phase).toBe('racing'))
      advanceClock(60_000)
      for (const { controller, raceSession, scoreStore } of clients) {
        raceSession.advance(0.05, { steering: 0, throttle: 1, braking: false })
        expect(raceSession.snapshot().result).toMatchObject({ mode: 'nearby', outcome: 'timeout', playerTime: null })
        expect(controller.snapshot().overlay.type).toBe('results')
        expect(scoreStore.record).not.toHaveBeenCalled()
      }
      await waitForUpdate(() => expect(host.snapshot().canRematch).toBe(true))
    } finally {
      for (const client of clients) client.controller.destroy()
    }
  })

  it('starts a Nearby rematch on the newly selected track', async () => {
    const track = createStarterTrack(asTrackId('rematch-start'), 1)
    const scenario = appNearbyPair(track)
    const { host, guest, h, g } = scenario
    try {
      h.controller.dispatch({ type: 'open-nearby' })
      g.controller.dispatch({ type: 'open-nearby' })
      await hostRaceRoom(host, { track, car: 'blue', laps: 1, lighting: 'day' })
      await readyAppNearbyPair(host, guest)
      await waitForUpdate(() => expect(h.controller.snapshot().overlay.type).toBe('none'))
      await releaseNearbyCountdown(guest, h.controller, g.controller)

      await finishNearbyRound(scenario)

      h.controller.dispatch({ type: 'leave-nearby' })
      expect(h.controller.snapshot().overlay).toEqual({ type: 'nearby', confirmLeave: true, leaveReturnTo: 'results' })
      h.controller.dispatch({ type: 'close-overlay' })
      expect(h.controller.snapshot().overlay.type).toBe('results')

      const alternateTrack = { ...createStarterTrack(asTrackId('rematch-track'), 2), name: 'Rematch Circuit' }
      h.trackStore.tracks.set(alternateTrack.id, alternateTrack)
      h.controller.dispatch({ type: 'nearby-select-next-track' })
      expect(h.controller.snapshot().overlay).toMatchObject({ type: 'track-library', purpose: 'nearby' })
      h.controller.dispatch({ type: 'select-track-for-race', id: alternateTrack.id })
      expect(h.controller.snapshot().overlay).toEqual({ type: 'nearby', rematch: true })
      expect(host.snapshot().track).toBe(alternateTrack.name)
      expect(host.setLaps(4)).toBe(true)
      expect(host.setWeather('snowstorm')).toBe(true)
      host.start()
      await waitForUpdate(() => {
        expect(h.controller.snapshot().overlay.type).toBe('nearby')
        expect(g.controller.snapshot().overlay.type).toBe('nearby')
        expect(guest.snapshot().phase).toBe('lobby')
      })
      expect(host.snapshot().lobbyTrack?.name).toBe(alternateTrack.name)
      expect(guest.snapshot().lobbyTrack?.name).toBe(alternateTrack.name)
      expect(guest.snapshot()).toMatchObject({ laps: 4, weather: 'snowstorm' })
    } finally {
      h.controller.destroy()
      g.controller.destroy()
    }
  })

  it('does not apply unsaved preferences to UI state when durable storage rejects the commit', () => {
    const { controller, preferencesStore } = setup()
    vi.mocked(preferencesStore.save).mockReturnValueOnce(false)
    controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, car: 'red' } })
    expect(controller.snapshot().preferences.car).toBe('blue')
    expect(controller.snapshot().notice).toContain('could not be saved')
    const next = { ...preferences, car: 'green' as const, audioEnabled: false }
    controller.dispatch({ type: 'set-preferences', preferences: next })
    expect(preferencesStore.save).toHaveBeenLastCalledWith(next)
    expect(controller.snapshot().preferences).toMatchObject(next)
    controller.destroy()
  })

  it('toggles personal favorites without changing track edit timestamps or geometry', () => {
    const track = createStarterTrack(asTrackId('favorite-track'), 7)
    const { controller, trackStore, preferencesStore } = setup(track)
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    controller.dispatch({ type: 'toggle-track-favorite', id: track.id })
    expect(controller.snapshot().preferences.favoriteTrackIds).toEqual([track.id])
    expect(preferencesStore.save).toHaveBeenCalledWith(expect.objectContaining({ favoriteTrackIds: [track.id] }))
    expect(trackStore.find(track.id)).toBe(track)
    controller.dispatch({ type: 'toggle-track-favorite', id: track.id })
    expect(controller.snapshot().preferences.favoriteTrackIds).toEqual([])
    vi.mocked(preferencesStore.save).mockReturnValueOnce(false)
    controller.dispatch({ type: 'toggle-track-favorite', id: track.id })
    expect(controller.snapshot().preferences.favoriteTrackIds).toEqual([])
    expect(controller.snapshot().notice).toContain('Could not save')
    controller.dispatch({ type: 'toggle-track-favorite', id: asTrackId('unknown') })
    expect(controller.snapshot().preferences.favoriteTrackIds).toEqual([])
    controller.destroy()
  })

  it.each(['solo', 'nearby'] as const)('preserves %s Cup entry context when adding or cancelling a track', (mode) => {
    const network = new NearbyNetwork()
    const nearby = new NearbyRace(network.endpoint('host'), () => true)
    const { controller, raceSession } = setup(undefined, false, undefined, nearby)
    const expected = mode === 'nearby' ? { type: 'cup', returnTo: 'nearby' } : { type: 'cup' }
    try {
      if (mode === 'nearby') controller.dispatch({ type: 'open-nearby' })
      controller.dispatch({ type: 'open-cup' })
      expect(controller.snapshot().overlay).toEqual(expected)
      controller.dispatch({ type: 'cup-add-track' })
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay).toEqual(expected)
      controller.dispatch({ type: 'cup-add-track' })
      controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
      expect(controller.snapshot().overlay).toEqual(expected)
      expect(controller.snapshot().cupProgress?.lineup).toContain('starter')
      expect(raceSession.start).not.toHaveBeenCalled()
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay).toEqual({ type: mode === 'nearby' ? 'nearby' : 'none' })
    } finally {
      controller.destroy()
      nearby.destroy()
    }
  })

  it('receives shared tracks from Create and restores the library on Back', () => {
    const network = new NearbyNetwork()
    const nearby = new NearbyRace(network.endpoint('guest'), () => true)
    const { controller } = setup(undefined, false, undefined, nearby)
    try {
      controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
      controller.dispatch({ type: 'scan-nearby-track' })
      expect(nearby.snapshot()).toMatchObject({ phase: 'scanning', purpose: 'share' })
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay).toMatchObject({ type: 'track-library', purpose: 'edit' })
      expect(nearby.snapshot().phase).toBe('idle')
    } finally {
      controller.destroy()
    }
  })

  it('hosts only after selecting a race-ready track, never starts a solo race', async () => {
    const advertise = vi.fn(async (_room: string) => undefined)
    const transport = nearbyTransportStub({ host: advertise })
    const nearby = new NearbyRace(transport, () => true)
    const { controller, raceSession } = setup(undefined, false, undefined, nearby)
    try {
      controller.dispatch({ type: 'open-nearby' })
      controller.dispatch({ type: 'open-track-library', purpose: 'nearby-host' })
      expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'nearby-host' })
      controller.dispatch({ type: 'start-race' })
      expect(raceSession.start).not.toHaveBeenCalled()
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay.type).toBe('nearby')

      controller.dispatch({ type: 'open-track-library', purpose: 'nearby-host' })
      controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
      expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'nearby' } })
      await waitForUpdate(() => expect(advertise).toHaveBeenCalledOnce())
      await waitForUpdate(() => expect(nearby.snapshot().phase).toBe('hosting'))
      expect(nearby.snapshot().track).toBe('Starter Circuit')
      expect(nearby.snapshot().canStart).toBe(false)
      nearby.start()
      controller.dispatch({ type: 'start-race' })
      expect(raceSession.start).not.toHaveBeenCalled()
    } finally {
      controller.destroy()
    }
  })

  it.each([false, true])('dismisses the idle multiplayer menu (transport available: %s)', (available) => {
    const network = new NearbyNetwork()
    const nearby = available ? new NearbyRace(network.endpoint('guest'), () => true) : undefined
    // Without native transport, the cloud marketplace is the reason Multiplayer is available.
    const cloud = available ? undefined : { snapshot: () => ({ userId: 'market-owner', trackBackupsAllowed: true }), accountEpoch: () => 4 } as unknown as CloudProgressPort
    const { controller } = setup(undefined, false, undefined, nearby, undefined, undefined, cloud)
    try {
      controller.dispatch({ type: 'open-nearby' })
      expect(controller.snapshot().overlay).toEqual({ type: 'nearby' })
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
      controller.dispatch({ type: 'open-nearby' })
      expect(controller.snapshot().overlay).toEqual({ type: 'nearby' })
    } finally {
      controller.destroy()
    }
  })

  it.each(['race', 'share'] as const)('dismisses multiplayer and stops %s discovery', async (purpose) => {
    const scan = vi.fn(async () => undefined)
    const stop = vi.fn(async () => undefined)
    const transport = nearbyTransportStub({ scan, stop })
    const nearby = new NearbyRace(transport, () => true)
    const { controller } = setup(undefined, false, undefined, nearby)
    try {
      controller.dispatch({ type: 'open-nearby' })
      nearby.scan('red', purpose)
      await waitForUpdate(() => expect(scan).toHaveBeenCalledOnce())
      expect(nearby.snapshot().phase).toBe('scanning')
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
      expect(nearby.snapshot().phase).toBe('idle')
      await waitForUpdate(() => expect(stop).toHaveBeenCalled())
    } finally {
      controller.destroy()
    }
  })

  it.each(['home', 'rematch'] as const)('requires explicit confirmation to leave a %s lobby', (entry) => {
    const transport = nearbyTransportStub()
    const nearby = new NearbyRace(transport, () => true)
    const track = createStarterTrack(asTrackId('starter'), 1)
    let start: ((race: NearbyStart) => void) | undefined
    vi.spyOn(nearby, 'onStart').mockImplementation(listener => {
      start = listener
      return () => undefined
    })
    const original = nearby.snapshot()
    vi.spyOn(nearby, 'snapshot').mockReturnValue({
      ...original, phase: 'lobby', purpose: 'race', role: 'host',
      localCar: 'green', localReady: true,
    })
    const close = vi.spyOn(nearby, 'close')
    const { controller, raceSession } = setup(track, false, undefined, nearby)
    try {
      controller.dispatch({ type: 'open-nearby' })
      if (entry === 'rematch') {
        if (!start) throw new Error('Missing start subscription')
        start({ track, car: 'green', laps: 2, lighting: 'day', weather: 'clear', gridSlot: 0 })
        expect(controller.snapshot().mode).toBe('race')
        controller.dispatch({ type: 'pause-race' })
        controller.dispatch({ type: 'leave-nearby' })
        expect(controller.snapshot().overlay).toEqual({ type: 'nearby', confirmLeave: true, leaveReturnTo: 'pause' })
        controller.dispatch({ type: 'close-overlay' })
        expect(controller.snapshot().overlay).toEqual({ type: 'pause' })
        controller.dispatch({ type: 'resume-race' })
        controller.dispatch({ type: 'open-nearby' })
      }

      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay).toEqual({ type: 'nearby', confirmLeave: true })
      expect(close).not.toHaveBeenCalled()
      expect(raceSession.stop).not.toHaveBeenCalled()

      // Back / Escape in the confirmation means Stay, not Leave.
      controller.dispatch({ type: 'close-overlay' })
      expect(controller.snapshot().overlay).toEqual({ type: 'nearby' })
      expect(close).not.toHaveBeenCalled()
      expect(nearby.snapshot()).toMatchObject({ localCar: 'green', localReady: true })

      controller.dispatch({ type: 'close-overlay' })
      controller.dispatch({ type: 'leave-nearby' })
      expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
      expect(close).toHaveBeenCalledOnce()
      if (entry === 'rematch') expect(raceSession.stop).toHaveBeenCalledOnce()
    } finally {
      controller.destroy()
    }
  })

  it('rejects a non-race-ready circuit before opening a Nearby room', () => {
    const advertise = vi.fn(async (_room: string) => undefined)
    const transport = nearbyTransportStub({ host: advertise })
    const nearby = new NearbyRace(transport, () => true)
    const incomplete = {
      ...createStarterTrack(asTrackId('incomplete-host'), 1),
      points: createStarterTrack(asTrackId('shape'), 1).points.slice(0, 3),
    }
    const { controller, raceSession } = setup(incomplete, false, undefined, nearby)
    try {
      controller.dispatch({ type: 'open-nearby' })
      controller.dispatch({ type: 'open-track-library', purpose: 'nearby-host' })
      const nearbySnapshot = vi.spyOn(nearby, 'snapshot')
      nearbySnapshot.mockClear()
      controller.dispatch({ type: 'select-track-for-race', id: incomplete.id })
      expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'nearby-host' })
      expect(nearbySnapshot).not.toHaveBeenCalled()
      expect(advertise).not.toHaveBeenCalled()
      expect(raceSession.start).not.toHaveBeenCalled()
    } finally {
      controller.destroy()
    }
  })

  it('asks for a player name and migrates tracks while preserving results and stable creator identity', () => {
    const seeded = createStarterTrack(asTrackId('local-legacy'), 1)
    const { controller, trackStore, preferencesStore } = setup({ ...seeded, creator: { id: 'local-user-123', name: 'Player' } })
    const starter = controller.snapshot().currentTrack
    const id = starter?.id
    const previousRevision = starter?.raceRevision
    controller.dispatch({ type: 'open-player-name' })
    expect(controller.snapshot().overlay.type).toBe('player-name')
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay.type).toBe('player-name')
    controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, creatorId: 'local-user-123' } })
    controller.dispatch({ type: 'set-player-name', name: ' A ' })
    expect(controller.snapshot().overlay.type).toBe('player-name')
    controller.dispatch({ type: 'set-player-name', name: 'Julien QC' })
    expect(controller.snapshot().overlay.type).toBe('none')
    expect(controller.snapshot().preferences.displayName).toBe('Julien QC')
    expect(controller.snapshot().currentTrack?.creator).toEqual({ id: 'local-user-123', name: 'Julien QC' })
    expect(trackStore.find(requireFixture(id))?.raceRevision).toBe(previousRevision)
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'open-player-name' })
    expect(controller.snapshot().overlay).toEqual({ type: 'player-name', returnTo: { type: 'options', returnTo: 'home' } })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay.type).toBe('options')
    expect(controller.snapshot().preferences.displayName).toBe('Julien QC')
    controller.dispatch({ type: 'open-player-name' })
    controller.dispatch({ type: 'set-player-name', name: 'Racer QC' })
    expect(controller.snapshot().overlay.type).toBe('options')
    expect(trackStore.find(requireFixture(id))?.creator).toEqual({ id: 'local-user-123', name: 'Racer QC' })
    expect(preferencesStore.save).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Racer QC', creatorId: 'local-user-123' }))
  })

  it('returns from topper editing to Profile and saves only after a successful commit', () => {
    const { controller, preferencesStore } = setup()
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'open-profile-topper' })
    const profile = { type: 'options', returnTo: 'home', tab: 'profile' }
    expect(controller.snapshot().overlay).toEqual({ type: 'profile-topper', returnTo: profile })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual(profile)
    controller.dispatch({ type: 'open-profile-topper' })
    const previous = controller.snapshot().preferences.playerIdentity
    vi.mocked(preferencesStore.save).mockReturnValueOnce(false)
    const identity = { icon: 'crown', color: 'gold' } as const
    controller.dispatch({ type: 'set-profile-topper', identity })
    expect(controller.snapshot().overlay.type).toBe('profile-topper')
    expect(controller.snapshot().preferences.playerIdentity).toEqual(previous)
    expect(controller.snapshot().notice).toContain('could not be saved')
    controller.dispatch({ type: 'set-profile-topper', identity })
    expect(controller.snapshot().overlay).toEqual(profile)
    expect(controller.snapshot().preferences.playerIdentity).toEqual(identity)
    expect(preferencesStore.save).toHaveBeenLastCalledWith(expect.objectContaining({ playerIdentity: identity }))
    controller.destroy()
  })

  it('rejects invalid topper identities without saving', () => {
    const { controller, preferencesStore } = setup()
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'open-profile-topper' })
    controller.dispatch({ type: 'set-profile-topper', identity: { icon: 'invalid', color: 'gold' } as never })
    expect(controller.snapshot().overlay.type).toBe('profile-topper')
    expect(controller.snapshot().notice).toContain('unavailable')
    expect(preferencesStore.save).not.toHaveBeenCalled()
    controller.destroy()
  })

  it('selects a free profile avatar during onboarding and changes it independently in Profile', () => {
    const { controller, preferencesStore } = setup()
    controller.dispatch({ type: 'open-player-name' })
    controller.dispatch({ type: 'set-player-name', name: 'Racer QC', avatarId: 'starter:rebel' })
    expect(controller.snapshot().preferences.profileAvatarId).toBe('starter:rebel')
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'open-profile-avatar' })
    const profile = { type: 'options', returnTo: 'home', tab: 'profile' }
    expect(controller.snapshot().overlay).toEqual({ type: 'profile-avatar', returnTo: profile })
    controller.dispatch({ type: 'set-profile-avatar', avatarId: 'starter:not-real' })
    expect(controller.snapshot().overlay.type).toBe('profile-avatar')
    expect(controller.snapshot().preferences.profileAvatarId).toBe('starter:rebel')
    controller.dispatch({ type: 'set-profile-avatar', avatarId: 'starter:champion' })
    expect(controller.snapshot().overlay).toEqual(profile)
    expect(preferencesStore.save).toHaveBeenLastCalledWith(expect.objectContaining({ profileAvatarId: 'starter:champion' }))
    controller.dispatch({ type: 'open-collection' })
    expect(controller.snapshot().overlay).toEqual({ type: 'racer-collection', returnTo: profile })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual(profile)
    controller.destroy()
  })

  it('opens Collection from the Cup and restores the Cup on close', () => {
    const { controller } = setup()
    controller.dispatch({ type: 'open-cup' })
    const cup = controller.snapshot().overlay
    expect(cup.type).toBe('cup')
    controller.dispatch({ type: 'open-collection' })
    expect(controller.snapshot().overlay).toEqual({ type: 'racer-collection', returnTo: cup })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual(cup)
    controller.destroy()
  })

  it('opens Collection from Home and restores Home on close', () => {
    const { controller } = setup()
    controller.dispatch({ type: 'open-collection' })
    expect(controller.snapshot().overlay).toEqual({ type: 'racer-collection', returnTo: { type: 'none' } })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'none' })
    controller.destroy()
  })

  it('keeps Collection separate from Garage', () => {
    const { controller } = setup()
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    const garage = controller.snapshot().overlay
    expect(garage.type).toBe('garage')
    controller.dispatch({ type: 'open-collection' })
    expect(controller.snapshot().overlay).toEqual(garage)
    controller.destroy()
  })

  it('saves the new route kind and launches a one-run Time Trial', () => {
    const starter = createStarterTrack(asTrackId('new-route'), 1)
    const track: Track = {
      ...starter,
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 1_200, y: 0, surface: 'street' }],
    }
    const { controller, trackStore, raceSession } = setup(track)
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'set-editor-tool', tool: 'start' })
    controller.dispatch({ type: 'editor', command: { type: 'set-route-kind', routeKind: 'point-to-point' } })
    expect(controller.snapshot().editorUi.tool).toBe('draw')
    expect(controller.snapshot().currentTrack?.raceRevision).toBeGreaterThan(track.updatedAt)
    controller.dispatch({ type: 'select-track-for-race', id: track.id })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(trackStore.find(track.id)?.routeKind).toBe('point-to-point')
    expect(controller.snapshot().overlay.type).toBe('race-setup')
    controller.dispatch({
      type: 'set-preferences',
      preferences: { ...preferences, raceMode: 'time-trial', raceLaps: 3 },
    })
    controller.dispatch({ type: 'start-race' })
    expect(raceSession.start).toHaveBeenCalledWith(
      expect.objectContaining({ routeKind: 'point-to-point' }),
      expect.objectContaining({ mode: 'time-trial', laps: 1 }),
    )
  })

  it('captures setup lighting without changing the track, and retains it on retry', () => {
    const { controller, raceSession, trackStore } = setup(undefined, true)
    const before = JSON.stringify(trackStore.find(asTrackId('starter')))
    controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
    controller.dispatch({ type: 'set-race-lighting', lighting: 'night' })
    controller.dispatch({ type: 'open-options', returnTo: 'race-setup' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().raceLighting).toBe('night')
    controller.dispatch({ type: 'start-race' })
    expect(raceSession.snapshot().setup?.lighting).toBe('night')
    expect(JSON.stringify(trackStore.find(asTrackId('starter')))).toBe(before)
    controller.dispatch({ type: 'restart-race' })
    expect(raceSession.snapshot().setup?.lighting).toBe('night')
    controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
    expect(controller.snapshot().raceLighting).toBe('day')
  })

  it('starts and finishes even when saving the last race fails', () => {
    const track = createStarterTrack(asTrackId('lost-write'), 1)
    const trackStore = new TrackMemory()
    trackStore.tracks.set(track.id, track)
    const scoreStore: ScoreStore = { forTrack: () => [], record: () => true, removeTrack: () => true }
    const session = createScenarioRace(scoreStore, { step: finishPlayerAt(12.5) })
    const controller = new AppController({ trackStore, scoreStore, lastRaceStore: { load: () => null, save: () => false }, preferencesStore: { load: () => preferences, save: () => true }, raceSession: session, geometry: new TrackGeometryService() })
    controller.dispatch({ type: 'start-race' })
    advanceToFirstRaceTick(session)
    expect(controller.snapshot().overlay.type).toBe('results')
    expect(session.snapshot().result?.playerTime).toBe(12.5)
  })

  it('does not refresh score history or award medals after Boost Practice', () => {
    const track = createStarterTrack(asTrackId('practice-unranked'), 1)
    const trackStore = new TrackMemory()
    trackStore.tracks.set(track.id, track)
    const forTrack = vi.fn(() => [] as ReturnType<ScoreStore['forTrack']>)
    const record = vi.fn(() => true)
    const scoreStore: ScoreStore = { forTrack, record, removeTrack: vi.fn(() => true) }
    const session = createScenarioRace(scoreStore, { step: finishPlayerAt(12.5) })
    const controller = new AppController({
      trackStore, scoreStore,
      lastRaceStore: { load: () => null, save: () => true },
      preferencesStore: { load: () => ({ ...preferences, raceMode: 'boost-practice' }), save: () => true },
      raceSession: session, geometry: new TrackGeometryService(),
    })
    forTrack.mockClear()
    controller.dispatch({ type: 'start-race' })
    advanceToFirstRaceTick(session)
    expect(controller.snapshot().overlay.type).toBe('results')
    expect(controller.snapshot().newTimeMedal).toBeNull()
    expect(forTrack).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
  })

  it('prepares the remembered race without starting or changing saved preferences', () => {
    const track = createStarterTrack(asTrackId('remembered'), 1)
    const trackStore = new TrackMemory()
    trackStore.tracks.set(track.id, track)
    const scoreStore: ScoreStore = { forTrack: () => [], record: () => true, removeTrack: () => true }
    const session = createScenarioRace(scoreStore)
    const start = vi.spyOn(session, 'start')
    const save = vi.fn(() => true)
    const saveLast = vi.fn(() => true)
    const lastRaceStore = { load: () => ({ trackId: track.id, course: courseIdentity(track), setup: {
      car: 'red' as const, difficulty: 'hard' as const, laps: 3, mode: 'normal' as const,
      lighting: 'night' as const, weather: 'thunderstorm' as const,
    } }), save: saveLast }
    const controller = new AppController({ trackStore, scoreStore, lastRaceStore,
      preferencesStore: { load: () => preferences, save }, raceSession: session, geometry: new TrackGeometryService() })
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'race-again' })
    const state = controller.snapshot()
    expect(state).toMatchObject({ mode: 'home', overlay: { type: 'race-setup' }, currentTrack: track,
      raceLighting: 'night', raceWeather: 'thunderstorm', preferences })
    expect(raceAgainPreferences(state)).toMatchObject({ car: 'red', difficulty: 'hard', raceLaps: 3, raceMode: 'normal' })
    expect(start).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(saveLast).not.toHaveBeenCalled()
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' }, preferences })
    expect(controller.snapshot().raceAgainSelection).toBeUndefined()
    controller.dispatch({ type: 'race-again' })
    controller.dispatch({ type: 'open-options', returnTo: 'race-setup' })
    controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, musicVolume: 0.5 } })
    expect(controller.snapshot().preferences).toMatchObject({ car: 'blue', difficulty: 'normal', musicVolume: 0.5 })
    controller.dispatch({ type: 'set-preferences', preferences: { ...controller.snapshot().preferences, difficulty: 'normal' }, raceDifficulty: true })
    expect(controller.snapshot().raceAgainSelection?.choices.difficulty).toBe('normal')
    controller.dispatch({ type: 'close-overlay' })
    expect(raceAgainPreferences(controller.snapshot()).difficulty).toBe('normal')
    controller.dispatch({ type: 'set-preferences', preferences: { ...raceAgainPreferences(controller.snapshot()), difficulty: 'hard' } })
    expect(save).toHaveBeenCalledTimes(2)
    controller.dispatch({ type: 'open-garage', returnTo: 'race-setup', restoreTab: 'paint' })
    expect(controller.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'race-setup', car: 'red', restoreTab: 'paint' })
    controller.dispatch({ type: 'close-overlay' })
    expect(raceAgainPreferences(controller.snapshot()).car).toBe('red')
    expect(save).toHaveBeenCalledTimes(2)
    controller.dispatch({ type: 'open-garage', returnTo: 'race-setup' })
    expect(controller.snapshot().overlay).toEqual({ type: 'garage', returnTo: 'race-setup', car: 'red' })
    controller.dispatch({ type: 'save-player-builds', builds: DEFAULT_PLAYER_BUILDS, car: 'green' })
    controller.dispatch({ type: 'close-overlay' })
    expect(raceAgainPreferences(controller.snapshot()).car).toBe('green')
    expect(save).toHaveBeenCalledTimes(3)
    controller.dispatch({ type: 'set-preferences', preferences: { ...raceAgainPreferences(controller.snapshot()), raceLaps: 4, raceMode: 'ghost' } })
    expect(controller.snapshot().preferences).toEqual({ ...preferences, musicVolume: 0.5, playerBuilds: DEFAULT_PLAYER_BUILDS })
    const beforeVisibility = controller.snapshot()
    controller.dispatch({ type: 'set-ghost-visibility', showGhost: false })
    expect(save).toHaveBeenLastCalledWith({ ...beforeVisibility.preferences, showGhost: false })
    expect(controller.snapshot().preferences.showGhost).toBe(false)
    expect(controller.snapshot().raceAgainSelection).toBe(beforeVisibility.raceAgainSelection)
    controller.dispatch({ type: 'start-race', setupMode: 'ghost' })
    expect(start).not.toHaveBeenCalled()
    expect(controller.snapshot().notice).toContain('ghost is no longer available')
    controller.dispatch({ type: 'start-race', setupMode: 'normal' })
    expect(start).toHaveBeenCalledWith(track, expect.objectContaining({
      car: 'green', difficulty: 'hard', laps: 4, mode: 'normal', lighting: 'night', weather: 'thunderstorm',
    }))
    expect(save).toHaveBeenCalledTimes(4)
    expect(saveLast).toHaveBeenCalledOnce()
  })

  it('rechecks a remembered track when Race Again is tapped', () => {
    const track = createStarterTrack(asTrackId('remembered'), 1)
    const trackStore = new TrackMemory()
    trackStore.tracks.set(track.id, track)
    const scoreStore: ScoreStore = { forTrack: () => [], record: () => true, removeTrack: () => true }
    const session = createScenarioRace(scoreStore)
    const lastRaceStore = { load: () => ({ trackId: track.id, course: courseIdentity(track), setup: { car: 'blue' as const, difficulty: 'normal' as const, laps: 2, mode: 'normal' as const, lighting: 'night' as const } }), save: () => true }
    const controller = new AppController({ trackStore, scoreStore, lastRaceStore, preferencesStore: { load: () => preferences, save: () => true }, raceSession: session, geometry: new TrackGeometryService() })
    expect(controller.snapshot().raceAgainTrackName).toBe(track.name)
    trackStore.remove(track.id)
    controller.dispatch({ type: 'race-again' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'track-library', purpose: 'race' }, notice: expect.stringContaining('no longer available') })
  })

  it('resumes unfinished and scored checkpoints and restores final standings without a race', () => {
    const store = memoryCupStore()
    const first = setup(undefined, false, store)
    first.controller.dispatch({ type: 'open-cup' })
    first.controller.dispatch({ type: 'start-cup' })
    first.controller.dispatch({ type: 'go-home' })
    const resumed = setup(undefined, false, store)
    resumed.controller.dispatch({ type: 'resume-cup' })
    expect(resumed.raceSession.start).toHaveBeenCalledWith(CUP_CIRCUITS[0]?.track, expect.objectContaining({ car: 'blue', difficulty: 'normal' }))
    const standings = cupWinningStandings()
    let cup = recordCupResult(createCup(), standings)
    store.save({ checkpoint: cup, bestPlacement: null })
    const afterScore = setup(undefined, false, store)
    afterScore.controller.dispatch({ type: 'resume-cup' })
    expect(afterScore.raceSession.start).toHaveBeenCalledWith(CUP_CIRCUITS[1]?.track, expect.anything())
    for (let i = 1; i < CUP_CIRCUITS.length; i++) cup = recordCupResult(advanceCup(cup), standings)
    store.save({ checkpoint: cup, bestPlacement: null })
    const final = setup(undefined, false, store)
    final.controller.dispatch({ type: 'resume-cup' })
    expect(final.controller.snapshot().overlay.type).toBe('cup-final')
    expect(final.raceSession.start).not.toHaveBeenCalled()
    final.controller.dispatch({ type: 'next-cup-race' })
    expect(store.load()).toEqual({ checkpoint: null, bestPlacement: 1, lineup: DEFAULT_CUP_TRACK_IDS, lastCompleted: cup, pendingPublications: [cup] })
  })

  it('keeps a completed Cup local when the player declines to publish', () => {
    const store = memoryCupStore()
    const cup = finishCupRounds(createCup(), DEFAULT_CUP_TRACK_IDS.length)
    store.save({ checkpoint: cup, bestPlacement: null })
    const publish = vi.fn()
    const { controller } = setupCupPublishing(store, '111', publish)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'resume-cup' })
    controller.dispatch({ type: 'next-cup-race', localOnly: true })
    expect(publish).not.toHaveBeenCalled()
    expect(store.load()).toMatchObject({ checkpoint: null, lastCompleted: cup, pendingPublications: [cup] })
    expect(controller.snapshot().overlay.type).toBe('none')
  })

  it.each(['success', 'failure'] as const)('publishes a completed Cup once from Finish and retains local data on %s', async outcome => {
    const store = memoryCupStore()
    const cup = finishCupRounds(createCup(), DEFAULT_CUP_TRACK_IDS.length)
    store.save({ checkpoint: cup, bestPlacement: null })
    const publish = vi.fn(async (): Promise<CupMutationResult> => {
      expect(store.load().lastCompleted).toEqual({ ...cup, publicationOwner: '111' })
      expect(store.load().pendingPublications).toHaveLength(1)
      if (outcome === 'failure') throw new Error('Network unavailable')
      return { accepted: true, action: 'publish' as const }
    })
    const { controller } = setupCupPublishing(store, '111', publish)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'resume-cup' })
    expect(publish).not.toHaveBeenCalled()
    controller.dispatch({ type: 'next-cup-race' })
    controller.dispatch({ type: 'next-cup-race' })
    await waitForUpdate(() => expect(publish).toHaveBeenCalledTimes(1))
    expect(publish).toHaveBeenCalledWith(completedCupSubmission(cup), 'Player', expect.any(AbortSignal))
    await waitForUpdate(() => expect(controller.snapshot().overlay.type).toBe('none'))
    expect(store.load().lastCompleted).toEqual({ ...cup, publicationOwner: '111' })
    expect(store.load().pendingPublications).toHaveLength(outcome === 'success' ? 0 : 1)
    expect(Boolean(store.load().lastCompletedPublished)).toBe(outcome === 'success')
    expect(controller.snapshot().notice).toContain(outcome === 'success' ? 'Cup published' : 'Publication not confirmed')
    if (outcome === 'failure') {
      publish.mockResolvedValueOnce({ entries: [], personalBest: { name: 'Player', car: 'blue', points: 40, timeMs: 40000, mine: true } })
      controller.dispatch({ type: 'open-cup' })
      controller.dispatch({ type: 'cup-navigate', view: 'completed' })
      controller.dispatch({ type: 'cup-publish-completed' })
      await waitForUpdate(() => expect(store.load().lastCompletedPublished).toBe(true))
      expect(publish).toHaveBeenCalledTimes(2)
    }
  })

  it.each([
    { week: Date.UTC(2026, 10, 30) / 86400000, solo: false, notice: 'Cup published · Your best is saved online.' },
    { week: Date.UTC(2026, 11, 7) / 86400000, solo: true, notice: 'Cup published · Podium rewards are based on final weekly standings.' },
  ])('publishes a weekly championship under its frozen week with the applicable reward message ($week)', async ({ week, solo, notice }) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime((week + 1) * 86400000)
    const standings = cupWinningStandings(solo ? weeklyCup(week).car : 'blue')
    const cup = finishCupRounds(solo ? createSoloWeeklyCup(week) : createWeeklyCup('blue', 'normal', week), 3, standings)
    const store = memoryCupStore()
    store.save({ checkpoint: cup, bestPlacement: null })
    const publish = successfulCupPublish(30, 30000)
    const { controller } = setupCupPublishing(store, '111', publish)
    try {
      controller.dispatch({ type: 'resume-cup' })
      controller.dispatch({ type: 'next-cup-race' })
      await waitForUpdate(() => expect(store.load().lastCompletedPublished).toBe(true))
      expect(publish).toHaveBeenCalledWith(expect.objectContaining({ board: solo ? 'weekly-v2' : 'weekly-v1', week, difficulty: 'normal' }), 'Player', expect.any(AbortSignal))
      expect(controller.snapshot().notice).toBe(notice)
    } finally { controller.destroy(); vi.useRealTimers() }
  })

  it('does not publish a weekly Cup under a different remembered account', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 1))
    const week = Date.UTC(2026, 10, 30) / 86400000
    const cup = finishCupRounds(createWeeklyCup('blue', 'normal', week, '111'), 3, cupWinningStandings(), Date.now)
    const store = memoryCupStore()
    store.save({ checkpoint: cup, bestPlacement: null })
    const publish = vi.fn()
    const { controller } = setupCupPublishing(store, '222', publish)
    try {
      controller.dispatch({ type: 'resume-cup' })
      controller.dispatch({ type: 'next-cup-race' })
      expect(publish).not.toHaveBeenCalled()
      expect(store.load().lastCompleted).toEqual(cup)
      expect(controller.snapshot().notice).toContain('original account')
    } finally { controller.destroy(); vi.useRealTimers() }
  })

  it('preserves multiple pending Cups across reloads and retries only the chosen result', async () => {
    const store = memoryCupStore()
    const finish = (ids: readonly string[], time: number) =>
      finishCupRounds(createCup('blue', 'normal', ids, '111'), ids.length, cupWinningStandings('blue', time))
    const first = finish(DEFAULT_CUP_TRACK_IDS, 10)
    const second = finish(CURATED_CUP_TRACK_IDS, 12)
    store.save({ checkpoint: second, bestPlacement: 1, lastCompleted: first })
    const offline = setup(undefined, false, store)
    offline.controller.dispatch({ type: 'resume-cup' })
    offline.controller.dispatch({ type: 'next-cup-race' })
    offline.controller.destroy()
    expect(store.load().pendingPublications).toEqual([first, second])
    const publish = successfulCupPublish(40, 40000)
    const { controller } = setupCupPublishing(store, '111', publish)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-cup' })
    controller.dispatch({ type: 'cup-navigate', view: 'completed' })
    controller.dispatch({ type: 'cup-publish-completed', index: 0 })
    await waitForUpdate(() => expect(store.load().pendingPublications).toEqual([second]))
    expect(publish).toHaveBeenCalledWith(completedCupSubmission(first), 'Player', expect.any(AbortSignal))
    expect(store.load().lastCompleted).toEqual(second)
    expect(store.load().lastCompletedPublished).toBeUndefined()
  })

  it('keeps a full closed-week archive from blocking a new account\'s Cup finish after UTC rollover', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 7))
    const store = memoryCupStore()
    const closedWeek = Date.UTC(2026, 10, 30) / 86400000
    const closed: ReturnType<typeof recordCupResult>[] = []
    for (let i = 0; i < 64; i++) {
      closed.push(finishCupRounds(createWeeklyCup('blue', 'normal', closedWeek, '111'), 3, cupWinningStandings('blue', 10 + i / 1000)))
    }
    const firstClosed = closed[0]
    if (!firstClosed) throw new Error('Expected the closed weekly archive fixture.')
    const current = finishCupRounds(createCup('blue', 'normal', DEFAULT_CUP_TRACK_IDS, '222'), DEFAULT_CUP_TRACK_IDS.length, cupWinningStandings('blue', 12))
    store.save({ checkpoint: current, bestPlacement: null, lastCompleted: firstClosed, pendingPublications: closed })
    const publish = successfulCupPublish(40, 40000)
    const { controller } = setupCupPublishing(store, '222', publish)
    try {
      controller.dispatch({ type: 'resume-cup' })
      controller.dispatch({ type: 'next-cup-race' })
      await waitForUpdate(() => expect(store.load().pendingPublications).toHaveLength(64))
      expect(publish).toHaveBeenCalledTimes(1)
      expect(store.load().pendingPublications?.[0]).toEqual(firstClosed)
      expect(store.load().lastCompleted).toEqual({ ...current, publicationOwner: '222' })
      controller.dispatch({ type: 'open-cup' })
      controller.dispatch({ type: 'cup-navigate', view: 'completed' })
      controller.dispatch({ type: 'cup-discard-publication', index: 0 })
      expect(store.load().pendingPublications).toHaveLength(63)
      expect(store.load().pendingPublications?.[0]).toEqual(closed[1])
    } finally { controller.destroy(); vi.useRealTimers() }
  })

  it('keeps the completed checkpoint and waits for durable archive before publishing', () => {
    const values = new Map<string, string>()
    let failSave = false
    const store = new BrowserCupRepository({ get: key => values.get(key) ?? null,
      set: (key, value) => { if (failSave) return false; values.set(key, value); return true },
      remove: key => values.delete(key) })
    const cup = finishCupRounds(createCup('blue', 'normal', DEFAULT_CUP_TRACK_IDS, '222'), DEFAULT_CUP_TRACK_IDS.length)
    store.save({ checkpoint: cup, bestPlacement: null })
    failSave = true
    const publish = vi.fn()
    const { controller } = setupCupPublishing(store, '222', publish)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'resume-cup' })
    controller.dispatch({ type: 'next-cup-race' })
    expect(publish).not.toHaveBeenCalled()
    expect(store.load().checkpoint).toEqual(cup)
    expect(controller.snapshot().cupProgress?.checkpoint).toEqual(cup)
    expect(controller.snapshot().notice).toContain('could not be saved')
  })

  it('retains a pending result when the server accepts it but the local confirmation write fails', async () => {
    const values = new Map<string, string>()
    let failConfirmation = true
    const store = new BrowserCupRepository({
      get: key => values.get(key) ?? null,
      set: (key, value) => {
        if (failConfirmation && JSON.parse(value).lastCompletedPublished === true) return false
        values.set(key, value); return true
      },
      remove: key => values.delete(key),
    })
    const cup = finishCupRounds(createCup('blue', 'normal', DEFAULT_CUP_TRACK_IDS, '111'), DEFAULT_CUP_TRACK_IDS.length)
    store.save({ checkpoint: cup, bestPlacement: null })
    const publish = successfulCupPublish(40, 40000)
    const { controller } = setupCupPublishing(store, '111', publish)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'resume-cup' })
    controller.dispatch({ type: 'next-cup-race' })
    await waitForUpdate(() => expect(controller.snapshot().notice).toContain('local confirmation could not be saved'))
    expect(store.load().pendingPublications).toEqual([cup])
    expect(controller.snapshot().cupProgress?.pendingPublications).toEqual([cup])
    expect(controller.snapshot().cupProgress?.lastCompletedPublished).toBe(false)
    failConfirmation = false
    controller.dispatch({ type: 'open-cup' })
    controller.dispatch({ type: 'cup-navigate', view: 'completed' })
    controller.dispatch({ type: 'cup-publish-completed' })
    await waitForUpdate(() => expect(store.load().lastCompletedPublished).toBe(true))
    expect(publish).toHaveBeenCalledTimes(2)
    expect(store.load().pendingPublications).toEqual([])
  })

  it.each([{ view: 'classic' as const }, { view: 'curated' as const }])('freezes the account for a new $view Cup', ({ view }) => {
    const cloud = { snapshot: () => ({ userId: '111' }) } as unknown as CloudProgressPort
    const { controller } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-cup' })
    controller.dispatch({ type: 'cup-navigate', view })
    controller.dispatch({ type: 'start-cup' })
    expect(controller.snapshot().cup?.publicationOwner).toBe('111')
  })

  it('retains a publishable weekly finish after local completion, reload and starting another Cup', () => {
    const store = memoryCupStore()
    const week = Date.UTC(2026, 10, 30) / 86400000
    const cup = finishCupRounds(createWeeklyCup('blue', 'normal', week), 3)
    expect(completedCupSubmission(cup)?.week).toBe(week)
    store.save({ checkpoint: cup, bestPlacement: null, lastCompleted: cup })
    const first = setup(undefined, false, store)
    first.controller.dispatch({ type: 'resume-cup' })
    first.controller.dispatch({ type: 'next-cup-race' })
    expect(store.load().checkpoint).toBeNull()
    expect(store.load().lastCompleted).toEqual(cup)
    first.controller.destroy()
    const second = setup(undefined, false, store)
    try {
      second.controller.dispatch({ type: 'open-cup' })
      second.controller.dispatch({ type: 'start-cup' })
      expect(second.controller.snapshot().cupProgress?.lastCompleted).toEqual(cup)
      expect(store.load().lastCompleted).toEqual(cup)
    } finally { second.controller.destroy() }
  })

  it('shows an official race record on Home without adding the circuit to saved tracks', () => {
    const { controller, raceSession, scoreStore } = setup(undefined, true)
    let scores: ReturnType<ScoreStore['forTrack']> = []
    vi.mocked(scoreStore.forTrack).mockImplementation((id) => id === 'official-harbor-grid' ? scores : [])
    vi.mocked(scoreStore.record).mockImplementation((_id, score) => { scores = [score]; return true })
    controller.dispatch({ type: 'select-track-for-race', id: asTrackId('official-harbor-grid') })
    controller.dispatch({ type: 'start-race' })
    advanceToFirstRaceTick(raceSession)
    controller.dispatch({ type: 'go-home' })
    expect(controller.snapshot().scoresByTrack['official-harbor-grid']?.[0]?.time).toBe(12.5)
    expect(controller.snapshot().tracks.map((track) => track.id)).toEqual(['starter'])
  })

  it('runs the cup from Home, retries without duplicate points, and restores the saved track', () => {
    const { controller, raceSession, trackStore } = setup(undefined, true)
    const finish = () => advanceToFirstRaceTick(raceSession)
    controller.dispatch({ type: 'open-cup' })
    controller.dispatch({ type: 'start-cup' })
    expect(controller.snapshot()).toMatchObject({ mode: 'race', cup: { index: 0 }, currentTrack: { id: 'official-harbor-grid' } })
    expect(raceSession.snapshot().setup).toMatchObject({ mode: 'normal', laps: 1 })
    finish()
    const first = controller.snapshot().cup
    expect(first?.rounds).toHaveLength(1)
    controller.dispatch({ type: 'restart-race' })
    expect(controller.snapshot().cup?.rounds).toHaveLength(0)
    finish()
    expect(controller.snapshot().cup?.rounds).toEqual(first?.rounds)
    for (const id of DEFAULT_CUP_TRACK_IDS.slice(1)) {
      controller.dispatch({ type: 'next-cup-race' })
      expect(controller.snapshot().currentTrack?.id).toBe(id)
      finish()
    }
    expect(controller.snapshot().cup?.rounds).toHaveLength(DEFAULT_CUP_TRACK_IDS.length)
    controller.dispatch({ type: 'next-cup-race' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', currentTrack: { id: 'starter' }, cup: null })
    expect(trackStore.list().map((track) => track.id)).toEqual(['starter'])
  })

  it('browses presets without changing the custom lineup and restores the builder after track selection', () => {
    const { controller, raceSession } = setup()
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-cup' })
    controller.dispatch({ type: 'cup-navigate', view: 'custom' })
    controller.dispatch({ type: 'cup-add-track' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'cup', view: 'custom' })
    controller.dispatch({ type: 'cup-add-track' })
    controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
    expect(controller.snapshot().overlay).toEqual({ type: 'cup', view: 'custom' })
    const custom = controller.snapshot().cupProgress?.lineup
    expect(custom).toContain('starter')
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'cup' })
    controller.dispatch({ type: 'cup-navigate', view: 'curated' })
    expect(controller.snapshot().cupProgress?.lineup).toEqual(custom)
    controller.dispatch({ type: 'start-cup' })
    expect(controller.snapshot().cup?.trackIds).toEqual(CURATED_CUP_TRACK_IDS)
    expect(controller.snapshot().cupProgress?.lineup).toEqual(custom)
    expect(raceSession.start).toHaveBeenCalledOnce()
  })

  it('loads and resumes the curated progression through its unique official tracks', () => {
    const store = memoryCupStore()
    const first = setup(undefined, true, store)
    let resumed: ReturnType<typeof setup> | undefined
    try {
      first.controller.dispatch({ type: 'open-cup' })
      first.controller.dispatch({ type: 'cup-load-curated' })
      expect(first.controller.snapshot().cupProgress?.lineup).toEqual(CURATED_CUP_TRACK_IDS)
      first.controller.dispatch({ type: 'start-cup' })
      expect(first.controller.snapshot().currentTrack?.id).toBe(CURATED_CUP_TRACK_IDS[0])
      advanceToFirstRaceTick(first.raceSession)
      first.controller.dispatch({ type: 'go-home' })
      first.controller.dispatch({ type: 'open-cup' })
      first.controller.dispatch({ type: 'cup-remove-track', index: 0 })
      expect(first.controller.snapshot().cupProgress?.lineup).toEqual(CURATED_CUP_TRACK_IDS.slice(1))
      expect(store.load().checkpoint?.trackIds).toEqual(CURATED_CUP_TRACK_IDS)

      resumed = setup(undefined, true, store)
      resumed.controller.dispatch({ type: 'resume-cup' })
      expect(resumed.controller.snapshot().currentTrack?.id).toBe(CURATED_CUP_TRACK_IDS[1])
      advanceToFirstRaceTick(resumed.raceSession)
      resumed.controller.dispatch({ type: 'next-cup-race' })
      expect(resumed.controller.snapshot().currentTrack?.id).toBe(CURATED_CUP_TRACK_IDS[2])
      expect(resumed.raceSession.snapshot().setup?.laps).toBe(1)
      advanceToFirstRaceTick(resumed.raceSession)
      resumed.controller.dispatch({ type: 'next-cup-race' })
      expect(resumed.controller.snapshot()).toMatchObject({ mode: 'home', cup: null })
      expect(store.load().checkpoint).toBeNull()
      expect(new Set(CURATED_CUP_TRACK_IDS).size).toBe(CURATED_CUP_TRACK_IDS.length)
    } finally {
      first.controller.destroy()
      resumed?.controller.destroy()
    }
  })


  it('opens the Updates category directly and returns to Home after closing', () => {
    const { controller } = setup()
    controller.dispatch({ type: 'open-options', returnTo: 'home', tab: 'updates' })
    expect(controller.snapshot().overlay).toEqual({ type: 'options', returnTo: 'home', tab: 'updates' })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'none' })
  })

  it('publishes immutable snapshots and coordinates mode transitions', () => {
    const { controller, raceSession } = setup()
    const listener = vi.fn()
    const unsubscribe = controller.subscribe(listener)

    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'start-race' })
    controller.dispatch({ type: 'pause-race' })

    expect(controller.snapshot()).toMatchObject({
      mode: 'race',
      paused: true,
      currentTrack: { name: 'Starter Circuit' },
    })
    expect(listener).toHaveBeenCalledTimes(3)
    expect(raceSession.start).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Starter Circuit' }),
      expect.objectContaining({ car: 'blue', difficulty: 'normal', laps: 2 }),
    )
    expect(raceSession.setPaused).toHaveBeenCalledWith(true)
    controller.dispatch({ type: 'resume-race' })
    expect(raceSession.setPaused).toHaveBeenLastCalledWith(false)
    controller.dispatch({ type: 'restart-race' })
    expect(raceSession.restart).toHaveBeenCalledOnce()
    controller.dispatch({ type: 'go-home' })
    expect(raceSession.stop).toHaveBeenCalledOnce()
    expect(controller.snapshot().mode).toBe('home')
    unsubscribe()
  })

  it('abandons a paused race into results without recording a score and can retry', () => {
    const { controller, raceSession, scoreStore } = setup(undefined, true)
    try {
      controller.dispatch({ type: 'start-race' })
      controller.dispatch({ type: 'abandon-race' })
      expect(raceSession.snapshot().result).toBeNull()
      controller.dispatch({ type: 'pause-race' })
      controller.dispatch({ type: 'abandon-race' })
      expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: true, overlay: { type: 'results' }, newTimeMedal: null })
      expect(raceSession.snapshot().result).toMatchObject({ outcome: 'abandoned', playerTime: null, newRecord: false })
      expect(scoreStore.record).not.toHaveBeenCalled()
      controller.dispatch({ type: 'restart-race' })
      expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
      expect(raceSession.snapshot().result).toBeNull()
    } finally { controller.destroy() }
  })

  it('does not award a Cup round or advance after abandoning', () => {
    const cupStore = memoryCupStore()
    const { controller, raceSession, scoreStore } = setup(undefined, true, cupStore)
    try {
      controller.dispatch({ type: 'open-cup' })
      controller.dispatch({ type: 'start-cup' })
      const checkpoint = cupStore.load().checkpoint
      controller.dispatch({ type: 'pause-race' })
      controller.dispatch({ type: 'abandon-race' })
      expect(controller.snapshot()).toMatchObject({ overlay: { type: 'results' }, cup: { index: 0, rounds: [] } })
      expect(raceSession.snapshot().result?.outcome).toBe('abandoned')
      expect(cupStore.load().checkpoint).toEqual(checkpoint)
      controller.dispatch({ type: 'next-cup-race' })
      expect(controller.snapshot().cup?.index).toBe(0)
      expect(scoreStore.record).not.toHaveBeenCalled()
    } finally { controller.destroy() }
  })

  it('returns from finished results to the existing editor and silences the race', () => {
    const { controller, raceSession, trackStore } = setup(undefined, true)
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'start-race' })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    advanceToFirstRaceTick(raceSession)
    expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: true, overlay: { type: 'results' } })

    controller.dispatch({ type: 'open-editor' })

    expect(controller.snapshot()).toMatchObject({ mode: 'editor', paused: false, overlay: { type: 'none' }, currentTrack: { id: 'starter' } })
    expect(raceSession.snapshot().state).toBeNull()
    expect(trackStore.find(asTrackId('starter'))?.trees).toContainEqual({ x: 4, y: 5 })
    expect(controller.snapshot().editor.trees).toContainEqual({ x: 4, y: 5 })
    controller.dispatch({ type: 'editor', command: { type: 'undo' } })
    expect(controller.snapshot().editor.trees).not.toContainEqual({ x: 4, y: 5 })
  })

  it('retries a finished race and returns home from its results', () => {
    const intercept = vi.spyOn(EditorExitFlow.prototype, 'intercept')
    const discard = vi.spyOn(EditorSession.prototype, 'discardPendingSave')
    onTestFinished(() => { intercept.mockRestore(); discard.mockRestore() })
    const { controller, raceSession } = setup(undefined, true)
    const input = { steering: 0, throttle: 1, braking: false }
    controller.dispatch({ type: 'start-race' })
    advanceToFirstRaceTick(raceSession, input)
    expect(controller.snapshot().overlay.type).toBe('results')
    controller.dispatch({ type: 'restart-race' })
    expect(controller.snapshot()).toMatchObject({ mode: 'race', paused: false, overlay: { type: 'none' } })
    expect(raceSession.snapshot().result).toBeNull()
    raceSession.advance(0.25, input)
    expect(raceSession.snapshot().state).toMatchObject({ phase: 'countdown', elapsed: 0 })
    advanceToFirstRaceTick(raceSession, input)
    expect(controller.snapshot().overlay.type).toBe('results')
    controller.dispatch({ type: 'go-home' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', paused: false, overlay: { type: 'none' } })
    expect(raceSession.snapshot().state).toBeNull()
    controller.destroy()
    expect(intercept).not.toHaveBeenCalled()
    expect(discard).not.toHaveBeenCalled()
  })

  it('cancels the rival finish window as soon as the player opens the track picker', () => {
    const { controller, raceSession } = setup(undefined, true)
    const input = { steering: 0, throttle: 1, braking: false }
    controller.dispatch({ type: 'start-race' })
    advanceToFirstRaceTick(raceSession, input)
    expect(raceSession.snapshot().result?.rivalsFinishing).toBe(true)

    controller.dispatch({ type: 'open-track-library', purpose: 'race' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'track-library' } })
    raceSession.advance(0.25, input)
    expect(raceSession.snapshot()).toMatchObject({ state: null, result: null })
  })

  it('races the best ghost using the active session setup', () => {
    const { controller, raceSession } = setup()
    controller.dispatch({ type: 'start-race' })
    const activeTrack = createStarterTrack(asTrackId('active'), 2)
    const activeSetup = { car: 'red' as const, difficulty: 'hard' as const, laps: 3, mode: 'normal' as const }
    vi.mocked(raceSession.snapshot).mockReturnValue({ track: activeTrack, setup: activeSetup } as ReturnType<RaceSessionPort['snapshot']>)
    raceSession.ghostTime = vi.fn(() => 100)
    controller.dispatch({ type: 'race-best-ghost' })
    const personal = { ...activeSetup, mode: 'ghost' as const }
    expect(raceSession.start).toHaveBeenLastCalledWith(activeTrack, personal)
    vi.mocked(raceSession.snapshot).mockReturnValue({ track: activeTrack, setup: { ...personal, ghostOpponent: 'creator' } } as ReturnType<RaceSessionPort['snapshot']>)
    controller.dispatch({ type: 'race-best-ghost' })
    expect(raceSession.ghostTime).toHaveBeenLastCalledWith(activeTrack, personal)
    expect(raceSession.start).toHaveBeenLastCalledWith(activeTrack, personal)
    expect(controller.snapshot().overlay.type).toBe('none')
  })

  it('keeps an incomplete track in the editor instead of starting a race', () => {
    const incomplete = {
      ...createStarterTrack(asTrackId('short'), 1),
      points: createStarterTrack(asTrackId('source'), 1).points.slice(0, 3),
    }
    const { controller } = setup(incomplete)

    controller.dispatch({ type: 'start-race' })

    expect(controller.snapshot()).toMatchObject({
      mode: 'editor',
      notice: 'Add more road to complete the circuit',
    })
  })


  it('seeds Race Track with the test car and discards temporary setup changes on Back', () => {
    const { controller, trackStore, raceSession, preferencesStore } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'open-editor-menu' })
    controller.dispatch({ type: 'select-editor-test-car', car: 'green' })
    controller.dispatch({ type: 'race-current-track' })
    expect(raceAgainPreferences(controller.snapshot()).car).toBe('green')
    controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, car: 'yellow' } })
    expect(raceAgainPreferences(controller.snapshot()).car).toBe('yellow')
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' },
      editorUi: { testCar: 'green' }, preferences: { car: 'blue' } })
    expect(controller.snapshot().raceAgainSelection).toBeUndefined()
    controller.dispatch({ type: 'race-current-track' })
    controller.dispatch({ type: 'start-race' })
    expect(raceSession.start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ car: 'green' }))
    expect(controller.snapshot().editorUi.testCar).toBeUndefined()
    expect(trackStore.save).not.toHaveBeenCalled()
    expect(preferencesStore.save).not.toHaveBeenCalled()
  })

  it('opens race setup from a saved editor track and Back returns to editing', () => {
    const { controller, trackStore, raceSession } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'open-editor-menu' })
    controller.dispatch({ type: 'race-current-track' })
    expect(controller.snapshot()).toMatchObject({
      mode: 'editor', overlay: { type: 'race-setup' }, currentTrack: { id: 'starter' },
    })
    expect(trackStore.save).not.toHaveBeenCalled()
    expect(raceSession.start).not.toHaveBeenCalled()
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' } })
  })

  it.each(['save', 'save-as', 'discard', 'cancel'] as const)(
    'editor Race handles %s without losing unsaved work, including retry after a failed save',
    choice => {
      const { controller, trackStore, raceSession } = setup()
      controller.dispatch({ type: 'open-editor' })
      controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
      controller.dispatch({ type: 'open-editor-menu' })
      controller.dispatch({ type: 'race-current-track' })
      expect(controller.snapshot()).toMatchObject({
        mode: 'editor', overlay: { type: 'editor-exit' },
      })
      expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
      expect(raceSession.start).not.toHaveBeenCalled()

      if (choice === 'save') {
        trackStore.save.mockReturnValueOnce(false)
        controller.dispatch({ type: 'resolve-editor-exit', choice })
        expect(controller.snapshot()).toMatchObject({
          mode: 'editor', overlay: { type: 'editor-exit' }, notice: 'Save unavailable.',
        })
        expect(controller.snapshot().editor.trees).toContainEqual({ x: 4, y: 5 })
        expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
        expect(raceSession.start).not.toHaveBeenCalled()
      }
      controller.dispatch({ type: 'resolve-editor-exit', choice })
      if (choice === 'save-as') {
        expect(controller.snapshot().overlay).toMatchObject({ type: 'track-name', purpose: 'save-as' })
        controller.dispatch({ type: 'save-as-track', name: 'Race Copy' })
      }
      if (choice === 'cancel') {
        expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'none' } })
        expect(controller.snapshot().editor.trees).toContainEqual({ x: 4, y: 5 })
        expect(trackStore.save).not.toHaveBeenCalled()
        return
      }
      expect(controller.snapshot()).toMatchObject({
        mode: 'editor', overlay: { type: 'race-setup' },
        currentTrack: { id: choice === 'save-as' ? 'created' : 'starter' },
      })
      const saved = trackStore.find(asTrackId(choice === 'save-as' ? 'created' : 'starter'))
      expect(saved?.trees.some(tree => tree.x === 4 && tree.y === 5)).toBe(choice !== 'discard')
      if (choice === 'save-as') {
        expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
      }
      expect(raceSession.start).not.toHaveBeenCalled()
    },
  )

  it('keeps a conflicting editor draft and offers Save As without refreshing the stale baseline', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'go-home' })
    trackStore.save.mockImplementation(track => {
      if (track.id === asTrackId('starter')) return false
      trackStore.tracks.set(track.id, track)
      return true
    })
    trackStore.failure = 'track_conflict'

    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(controller.snapshot()).toMatchObject({
      mode: 'editor', overlay: { type: 'editor-exit' },
      notice: 'This track changed in another window. Your draft is still open; choose Save As to keep it.',
    })
    expect(controller.snapshot().editor.trees).toContainEqual({ x: 4, y: 5 })
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(controller.snapshot().notice).toContain('changed in another window')
    expect(controller.snapshot().editor.trees).toContainEqual({ x: 4, y: 5 })

    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save-as' })
    controller.dispatch({ type: 'save-as-track', name: 'Conflict copy' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', currentTrack: { id: 'created', name: 'Conflict copy' } })
    expect(trackStore.find(asTrackId('created'))?.trees).toContainEqual({ x: 4, y: 5 })
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
  })

  it('keeps an incomplete track editable when Race is chosen from the editor menu', () => {
    const incomplete = { ...createStarterTrack(asTrackId('incomplete'), 1), recoveryCheckpoints: [] }
    const { controller, raceSession } = setup(incomplete)
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'open-editor-menu' })
    controller.dispatch({ type: 'race-current-track' })
    expect(controller.snapshot()).toMatchObject({
      mode: 'editor', overlay: { type: 'none' },
      notice: expect.stringContaining('Add a checkpoint'),
    })
    expect(raceSession.start).not.toHaveBeenCalled()
  })

  it('edits only a draft until Save, and never autosaves on destroy', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    expect(trackStore.save).not.toHaveBeenCalled()
    controller.dispatch({ type: 'go-home' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'cancel' })
    expect(controller.snapshot().mode).toBe('editor')
    controller.destroy()
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
  })

  it('retains the draft after a failed exit save, then leaves after retrying with normalized road data', () => {
    const { controller, trackStore } = setup()
    trackStore.save.mockImplementation((track) => {
      const normalized = decodeTrack(track, 500)
      if (!normalized) return false
      trackStore.tracks.set(normalized.id, normalized)
      return true
    })
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: {
      type: 'add-point', point: { id: 'additional', x: 250, y: 100, surface: 'street' },
    } })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'go-home' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    trackStore.save.mockReturnValueOnce(false)
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'editor-exit' }, notice: 'Save unavailable.' })
    expect(controller.snapshot().editor.trees).toContainEqual({ x: 4, y: 5 })
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
    expect(trackStore.find(asTrackId('starter'))?.points.at(-1)).toHaveProperty('structure', 'surface')
    expect(trackStore.find(asTrackId('starter'))?.trees).toContainEqual({ x: 4, y: 5 })
  })

  it('Save commits and resumes a direct race start', () => {
    const type = 'start-race' as const
    const { controller, trackStore, raceSession } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', overlay: { type: 'editor-exit' } })
    expect(raceSession.start).not.toHaveBeenCalled()
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(trackStore.find(asTrackId('starter'))?.trees).toContainEqual({ x: 4, y: 5 })
    expect(controller.snapshot().mode).toBe('race')
  })

  it('saves tags independently and keeps them through the next geometry save', () => {
    const { controller, trackStore } = setup()
    const id = asTrackId('created')
    controller.dispatch({ type: 'start-track-draft' })
    controller.dispatch({ type: 'save-current-track' })
    controller.dispatch({ type: 'save-new-track', name: 'City run', tags: ['technical'] })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'open-editor-menu' })
    controller.dispatch({ type: 'set-track-tags', id, tags: ['bridges'] })
    expect(trackStore.find(id)).toMatchObject({ tags: ['bridges'], trees: [] })
    expect(controller.snapshot().currentTrack).toMatchObject({ tags: ['bridges'], trees: [{ x: 4, y: 5 }] })
    controller.dispatch({ type: 'save-current-track' })
    expect(trackStore.find(id)).toMatchObject({ tags: ['bridges'], trees: [{ x: 4, y: 5 }] })
    controller.destroy()
  })

  it('Discard reverts draft geometry and name before opening the race picker', () => {
    const purpose = 'race' as const
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'rename-track', name: 'Renamed' })
    expect(controller.snapshot().currentTrack).toMatchObject({ name: 'Renamed', trees: expect.arrayContaining([{ x: 4, y: 5 }]) })
    expect(trackStore.find(asTrackId('starter'))?.name).toBe('Starter Circuit')
    controller.dispatch({ type: 'open-track-library', purpose })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'discard' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose })
    expect(controller.snapshot().currentTrack?.name).toBe('Starter Circuit')
    expect(controller.snapshot().currentTrack?.trees).not.toContainEqual({ x: 4, y: 5 })
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
  })

  it('guards a race selection without accidentally saving prior edits', () => {
    const type = 'select-track-for-race' as const
    const { controller, trackStore } = setup()
    const other = createStarterTrack(asTrackId('other'), 2)
    trackStore.tracks.set(other.id, other)
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type, id: other.id })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'discard' })
    expect(controller.snapshot().currentTrack?.id).toBe(other.id)
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
  })

  it('Save As creates a distinct track, validates names and preserves the original', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'go-home' })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save-as' })
    controller.dispatch({ type: 'save-as-track', name: 'Starter Circuit' })
    expect(controller.snapshot().notice).toBe('That track name is already in use.')
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save-as' })
    controller.dispatch({ type: 'save-as-track', name: 'New Circuit' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', currentTrack: { id: 'created', name: 'New Circuit' } })
    expect(trackStore.find(asTrackId('created'))?.trees).toContainEqual({ x: 4, y: 5 })
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
  })

  it('keeps a shared original read-only and saves an independently editable copy', () => {
    const original: Track = {
      ...createStarterTrack(asTrackId('shared-original'), 1),
      origin: 'imported',
      creator: { id: 'remote-creator', name: 'Other Racer' },
      signedSource: 'original signed export',
    }
    const { controller, trackStore } = setup(original)
    const edit = { type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } } as const
    controller.dispatch({ type: 'select-track-for-edit', id: original.id })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', editorUi: { tool: 'pan' } })
    controller.dispatch(edit)
    controller.dispatch({ type: 'rename-track', name: 'Replacement' })
    expect(controller.snapshot().currentTrack).toEqual(original)
    expect(controller.snapshot().notice).toContain('read-only')

    controller.dispatch({ type: 'save-current-track' })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'track-name', purpose: 'save-as' })
    expect(trackStore.save).not.toHaveBeenCalled()
    controller.dispatch({ type: 'save-as-track', name: 'New Circuit' })
    const copy = trackStore.find(asTrackId('created'))
    expect(copy).toMatchObject({ name: 'New Circuit', origin: 'local', points: original.points })
    expect(copy).not.toHaveProperty('signedSource')
    expect(copy).not.toHaveProperty('creator')
    controller.dispatch(edit)
    controller.dispatch({ type: 'save-current-track' })
    expect(trackStore.find(asTrackId('created'))?.trees).toContainEqual({ x: 4, y: 5 })
    expect(trackStore.find(original.id)).toEqual(original)
  })

  it('allows racing an imported shared track without saving or modifying the original', () => {
    const original: Track = {
      ...createStarterTrack(asTrackId('shared-race'), 1),
      origin: 'imported',
      creator: { id: 'remote-creator', name: 'Other Racer' },
      signedSource: 'original signed export',
    }
    const { controller, trackStore, raceSession } = setup(original)
    try {
      controller.dispatch({ type: 'open-track-library', purpose: 'race' })
      controller.dispatch({ type: 'select-track-for-race', id: original.id })

      expect(controller.snapshot()).toMatchObject({
        overlay: { type: 'race-setup' },
        currentTrack: { id: original.id, origin: 'imported' },
      })
      expect(trackStore.find(original.id)).toEqual(original)
      expect(trackStore.save).not.toHaveBeenCalled()
      expect(raceSession.start).not.toHaveBeenCalled()
    } finally {
      controller.destroy()
    }
  })

  it('Save As resumes a pending race using the new track without overwriting the source', () => {
    const { controller, trackStore, raceSession } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'start-race' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save-as' })
    controller.dispatch({ type: 'save-as-track', name: 'Alternate Circuit' })
    expect(controller.snapshot()).toMatchObject({
      mode: 'race',
      currentTrack: { id: 'created', name: 'Alternate Circuit' },
    })
    expect(trackStore.find(asTrackId('created'))?.trees).toContainEqual({ x: 4, y: 5 })
    expect(trackStore.find(asTrackId('starter'))?.trees).not.toContainEqual({ x: 4, y: 5 })
    expect(raceSession.start).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'created' }),
      expect.anything(),
    )
  })

  it('undoing the whole edit returns to clean without prompting', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'open-editor' })
    const original = controller.snapshot().editor.points[0]
    const point = { x: 999, y: 888 }
    controller.dispatch({ type: 'editor', command: { type: 'move-point', index: 0, point } })
    expect(controller.snapshot().editor.points[0]).toMatchObject(point)
    controller.dispatch({ type: 'editor', command: { type: 'undo' } })
    expect(controller.snapshot().editor.points[0]).toEqual(original)
    controller.dispatch({ type: 'editor', command: { type: 'redo' } })
    expect(controller.snapshot().editor.points[0]).toMatchObject(point)
    controller.dispatch({ type: 'editor', command: { type: 'undo' } })
    controller.dispatch({ type: 'go-home' })
    expect(controller.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
    expect(trackStore.save).not.toHaveBeenCalled()
  })

  it('does not resurrect a deleted unsaved track', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 4, y: 5 } } })
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'discard' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'edit' })
    controller.dispatch({ type: 'delete-track', id: asTrackId('starter') })
    expect(controller.snapshot().overlay.type).toBe('track-delete')
    expect(trackStore.find(asTrackId('starter'))).toBeDefined()
    controller.dispatch({ type: 'confirm-track-delete', id: asTrackId('starter') })
    expect(trackStore.find(asTrackId('starter'))).toBeUndefined()
    controller.destroy()
    expect(trackStore.find(asTrackId('starter'))).toBeUndefined()
  })

  it('creates and renames tracks through typed library commands', () => {
    const { controller, trackStore } = setup()

    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    expect(controller.snapshot().overlay).toEqual({
      type: 'track-library',
      purpose: 'edit',
    })

    controller.dispatch({ type: 'create-track', name: '  Alpine   Loop ' })
    expect(controller.snapshot()).toMatchObject({
      mode: 'editor',
      overlay: { type: 'none' },
      currentTrack: { id: 'created', name: 'Alpine Loop' },
    })
    expect(trackStore.find(asTrackId('created'))?.points).toEqual([])

    controller.dispatch({ type: 'rename-track', name: 'Summit Ring' })
    expect(controller.snapshot().currentTrack?.name).toBe('Summit Ring')
  })

  it('rejects incomplete race selections and opens setup for ready tracks', () => {
    const incomplete = {
      ...createStarterTrack(asTrackId('short'), 1),
      points: createStarterTrack(asTrackId('source'), 1).points.slice(0, 3),
      lighting: 'night' as const,
    }
    const { controller, trackStore } = setup(incomplete)
    const ready = {
      ...createStarterTrack(asTrackId('ready'), 2),
      lighting: 'night' as const,
    }
    trackStore.tracks.set(ready.id, ready)

    controller.dispatch({
      type: 'open-track-library',
      purpose: 'race',
    })
    controller.dispatch({
      type: 'select-track-for-race',
      id: incomplete.id,
    })
    expect(controller.snapshot()).toMatchObject({
      overlay: { type: 'track-library', purpose: 'race' },
      notice: 'Add more road to complete the circuit',
    })

    controller.dispatch({ type: 'select-track-for-race', id: ready.id })
    expect(controller.snapshot()).toMatchObject({
      overlay: { type: 'race-setup' },
      currentTrack: { id: 'ready' },
      raceLighting: 'night',
    })


    controller.dispatch({ type: 'open-options', returnTo: 'race-setup' })
    controller.dispatch({ type: 'set-preferences', preferences: {
      ...controller.snapshot().preferences, raceLaps: 3, pedalMode: 'manual',
    } })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot()).toMatchObject({
      overlay: { type: 'race-setup' }, currentTrack: { id: 'ready' },
      preferences: { raceLaps: 3 },
    })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
  })

  it('deletes scores and selects the newest remaining track', () => {
    const first = createStarterTrack(asTrackId('first'), 1)
    const { controller, trackStore, scoreStore } = setup(first)
    const newest = createStarterTrack(asTrackId('newest'), 10)
    trackStore.tracks.set(newest.id, newest)

    controller.dispatch({ type: 'open-track-library', purpose: 'race' })
    controller.dispatch({ type: 'delete-track', id: first.id })
    expect(controller.snapshot().overlay).toMatchObject({ type: 'track-delete', track: { id: first.id } })
    expect(trackStore.find(first.id)).toBeDefined()
    expect(scoreStore.removeTrack).not.toHaveBeenCalled()
    controller.dispatch({ type: 'confirm-track-delete', id: newest.id })
    expect(trackStore.find(newest.id)).toBeDefined()
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
    controller.dispatch({ type: 'confirm-track-delete', id: first.id })
    expect(trackStore.find(first.id)).toBeDefined()
    controller.dispatch({ type: 'delete-track', id: first.id })
    controller.dispatch({ type: 'confirm-track-delete', id: first.id })
    expect(controller.snapshot().overlay).toEqual({ type: 'track-library', purpose: 'race' })
    expect(trackStore.find(first.id)).toBeUndefined()

    expect(scoreStore.removeTrack).toHaveBeenCalledWith(first.id)
    expect(controller.snapshot().currentTrack?.id).toBe('newest')
    expect(controller.snapshot().editor.points).toEqual(newest.points)
  })

  it('does not remove saved scores when a stale track delete conflicts', () => {
    const track = createStarterTrack(asTrackId('stale-delete'), 1)
    const { controller, trackStore, scoreStore } = setup(track)
    trackStore.remove = vi.fn(() => false)
    trackStore.failure = 'track_conflict'
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    controller.dispatch({ type: 'delete-track', id: track.id })
    controller.dispatch({ type: 'confirm-track-delete', id: track.id })
    expect(controller.snapshot().notice).toBe('This track changed in another window. Refresh the page before deleting it.')
    expect(trackStore.find(track.id)).toBeDefined()
    expect(scoreStore.removeTrack).not.toHaveBeenCalled()
  })

  it('does not offer confirmation for system tracks or a non-management picker', () => {
    const seeded = { ...createStarterTrack(asTrackId('system-starter-circuit'), 1), origin: 'seeded' as const }
    const { controller, trackStore } = setup(seeded)
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    controller.dispatch({ type: 'delete-track', id: seeded.id })
    expect(controller.snapshot().overlay.type).toBe('track-library')
    controller.dispatch({ type: 'confirm-track-delete', id: seeded.id })
    expect(trackStore.find(seeded.id)).toBeDefined()
    const personal = createStarterTrack(asTrackId('personal'), 2)
    trackStore.tracks.set(personal.id, personal)
    controller.dispatch({ type: 'open-track-library', purpose: 'cup' })
    controller.dispatch({ type: 'delete-track', id: personal.id })
    expect(controller.snapshot().overlay.type).toBe('track-library')
    expect(trackStore.find(personal.id)).toBeDefined()
  })

  it('persists terrain changes through the editor command boundary', () => {
    const { controller, trackStore } = setup()
    controller.dispatch({ type: 'set-editor-tool', tool: 'paint' })
    controller.dispatch({ type: 'request-editor-camera', action: 'fit' })
    expect(controller.snapshot().editorUi).toMatchObject({ tool: 'paint', cameraRequest: { sequence: 1, action: 'fit' } })

    controller.dispatch({
      type: 'editor',
      command: {
        type: 'paint-terrain',
        cells: [{ column: 2, row: 3 }],
        kind: 'hill',
      },
    })

    expect(controller.snapshot().editor.terrain.cells).toEqual([
      { column: 2, row: 3, kind: 'hill' },
    ])
    expect(controller.snapshot().currentTrack?.terrain.cells).toEqual([
      { column: 2, row: 3, kind: 'hill' },
    ])
    controller.dispatch({ type: 'save-current-track' })
    expect(trackStore.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        terrain: {
          cellSize: 32,
          cells: [{ column: 2, row: 3, kind: 'hill' }],
        },
      }),
    )
  })

  it('reports rejected terrain expansion and water-tree edits without changing the draft or persistence', () => {
    const base = createStarterTrack(asTrackId('bounded'), 1)
    const track = {
      ...base,
      terrain: normalizeTerrain({
        cells: [
          { column: TERRAIN_LIMITS.maximumCoordinate, row: 0, kind: 'hill' },
          { column: 0, row: 0, kind: 'water' },
        ],
      }),
    }
    const { controller, trackStore } = setup(track)
    const before = controller.snapshot()

    controller.dispatch({ type: 'editor', command: { type: 'expand', factor: 2 } })
    expect(controller.snapshot().editor).toBe(before.editor)
    expect(controller.snapshot().currentTrack).toBe(before.currentTrack)
    expect(controller.snapshot().notice).toBe('Expand cancelled: transformed terrain would exceed the map boundary.')
    expect(trackStore.save).not.toHaveBeenCalled()

    controller.dispatch({ type: 'editor', command: { type: 'add-tree', tree: { x: 16, y: 16 } } })
    expect(controller.snapshot().editor).toBe(before.editor)
    expect(controller.snapshot().currentTrack).toBe(before.currentTrack)
    expect(controller.snapshot().notice).toBe('Trees cannot be placed in water.')
    expect(trackStore.save).not.toHaveBeenCalled()
  })
})

describe('scenery persistence', () => {
  it('keeps the copy brush ephemeral while a stamped house participates in draft undo', () => {
    const prop = { kind: 'city-house', x: 100, y: 100, facing: 'east', variant: 1 } as const
    const original = {
      ...createStarterTrack(asTrackId('copy-brush'), 1), environmentId: 'cityscape' as const, scenery: [prop],
    }
    const { controller, trackStore } = setup(original)
    try {
      controller.dispatch({ type: 'open-editor' })
      controller.dispatch({ type: 'set-editor-tool', tool: 'tree' })
      controller.dispatch({ type: 'select-editor-scenery', target: { type: 'prop', index: 0 } })
      const beforeCopy = controller.snapshot()
      controller.dispatch({ type: 'set-editor-scenery-copy', copy: prop })
      expect(controller.snapshot().editorUi).toMatchObject({ selectedScenery: null, sceneryCopy: prop })
      expect(controller.snapshot().editor).toBe(beforeCopy.editor)
      expect(controller.snapshot().currentTrack).toBe(beforeCopy.currentTrack)
      const stamped = { ...prop, x: 400, y: 400 }
      controller.dispatch({ type: 'editor', command: { type: 'add-scenery-prop', prop: stamped } })
      expect(controller.snapshot().currentTrack?.scenery).toEqual([prop, stamped])
      controller.dispatch({ type: 'editor', command: { type: 'undo' } })
      expect(controller.snapshot().currentTrack?.scenery).toEqual([prop])
      controller.dispatch({ type: 'set-editor-scenery-copy', copy: null })
      expect(controller.snapshot().editorUi).not.toHaveProperty('sceneryCopy')
      expect(trackStore.save).not.toHaveBeenCalled()
    } finally {
      controller.destroy()
    }
  })

  it('clears the copy brush only after confirming a draft discard', () => {
    const prop = { kind: 'city-house', x: 100, y: 100, facing: 'east' } as const
    const original = {
      ...createStarterTrack(asTrackId('copy-brush-discard'), 1), environmentId: 'cityscape' as const, scenery: [],
    }
    const { controller, trackStore } = setup(original)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'set-editor-tool', tool: 'tree' })
    controller.dispatch({ type: 'set-editor-scenery', choice: 'city-house', variant: 2 })
    controller.dispatch({ type: 'editor', command: { type: 'add-scenery-prop', prop } })
    controller.dispatch({ type: 'select-editor-scenery', target: { type: 'prop', index: 0 } })
    controller.dispatch({ type: 'set-editor-scenery-copy', copy: prop })

    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    expect(controller.snapshot().overlay.type).toBe('editor-exit')
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'cancel' })
    expect(controller.snapshot().editorUi.sceneryCopy).toBe(prop)

    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'discard' })
    expect(controller.snapshot()).toMatchObject({
      currentTrack: { id: original.id, scenery: [] },
      overlay: { type: 'track-library', purpose: 'edit' },
      editorUi: { sceneryChoice: 'city-house', sceneryVariant: 2 },
    })
    expect(controller.snapshot().editorUi).not.toHaveProperty('sceneryCopy')
    expect(trackStore.save).not.toHaveBeenCalled()
  })

  it('clears the copy brush when reopening the same saved track', () => {
    const tree = { x: 100, y: 100, season: 'winter' } as const
    const original = { ...createStarterTrack(asTrackId('copy-brush-reload'), 1), trees: [tree] }
    const { controller } = setup(original)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'set-editor-tool', tool: 'tree' })
    controller.dispatch({ type: 'select-editor-scenery', target: { type: 'tree', index: 0 } })
    controller.dispatch({ type: 'set-editor-scenery-copy', copy: tree })
    controller.dispatch({ type: 'open-track-library', purpose: 'edit' })
    expect(controller.snapshot().editorUi.sceneryCopy).toBe(tree)
    controller.dispatch({ type: 'select-track-for-edit', id: original.id })
    expect(controller.snapshot()).toMatchObject({ mode: 'editor', currentTrack: { id: original.id, trees: [tree] } })
    expect(controller.snapshot().editorUi).not.toHaveProperty('sceneryCopy')
  })

  it('preserves authored scenery through environment changes and undo/redo before an explicit save', () => {
    const original = createStarterTrack(asTrackId('theme-round-trip'), 1)
    const { controller, trackStore } = setup(original)
    try {
      controller.dispatch({ type: 'open-editor' })
      controller.dispatch({ type: 'editor', command: { type: 'set-environment', environmentId: 'cityscape' } })
      const placed = { kind: 'city-bus-stop' as const, x: 40, y: 40 }
      const moved = { ...placed, x: 86, y: 9 }
      controller.dispatch({ type: 'editor', command: { type: 'add-scenery-prop', prop: placed } })
      controller.dispatch({ type: 'set-editor-tool', tool: 'tree' })
      const target = { type: 'prop' as const, index: 0 }
      controller.dispatch({ type: 'select-editor-scenery', target })
      controller.dispatch({ type: 'preview-scenery-rotation', target, rotation: 45 })
      expect(controller.snapshot().sceneryRotationPreview).toEqual({ target, rotation: 45 })
      controller.dispatch({ type: 'editor', command: { type: 'move-scenery-prop', index: 0, position: { x: moved.x, y: moved.y } } })
      expect(controller.snapshot().sceneryRotationPreview).toBeNull()
      expect(controller.snapshot().editor.scenery).toEqual([moved])
      controller.dispatch({ type: 'editor', command: { type: 'undo' } })
      expect(controller.snapshot().editor.scenery).toEqual([placed])
      controller.dispatch({ type: 'editor', command: { type: 'redo' } })
      expect(controller.snapshot().editor.scenery).toEqual([moved])
      for (const environmentId of ['desert', 'cityscape'] as const) {
        controller.dispatch({ type: 'editor', command: { type: 'set-environment', environmentId } })
        expect(controller.snapshot().editor.scenery).toEqual([moved])
      }
      expect(trackStore.find(original.id)?.scenery ?? []).toEqual([])
      controller.dispatch({ type: 'save-current-track' })
      expect(trackStore.find(original.id)).toMatchObject({ environmentId: 'cityscape', scenery: [moved] })
    } finally {
      controller.destroy()
    }
  })

  it('saves scenery changes as race-affecting edits and preserves road revision increments', () => {
    const original = createStarterTrack(asTrackId('first'), 1)
    const { controller, trackStore } = setup(original)
    const other = createStarterTrack(asTrackId('second'), 2)
    trackStore.tracks.set(other.id, other)
    controller.dispatch({ type: 'editor', command: { type: 'set-environment', environmentId: 'cityscape' } })
    controller.dispatch({ type: 'editor', command: { type: 'add-scenery-prop', prop: { kind: 'city-house', x: 100, y: 100 } } })
    expect(controller.snapshot().currentTrack?.raceRevision).toBeGreaterThan(original.raceRevision ?? original.updatedAt)
    controller.dispatch({ type: 'select-track-for-edit', id: other.id })
    controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' })
    expect(trackStore.find(original.id)?.scenery).toEqual([{ kind: 'city-house', x: 100, y: 100 }])
    controller.dispatch({ type: 'select-track-for-edit', id: original.id })
    expect(controller.snapshot().editor.environmentId).toBe('cityscape')
    controller.dispatch({ type: 'editor', command: { type: 'add-point', point: { x: 0, y: 0, surface: 'street' } } })
    const firstRevision = controller.snapshot().currentTrack?.raceRevision ?? 0
    controller.dispatch({ type: 'editor', command: { type: 'add-point', point: { x: 1, y: 1, surface: 'street' } } })
    expect(controller.snapshot().currentTrack?.raceRevision).toBe(firstRevision + 1)
  })
})

describe('cloud gameplay inventory', () => {
  function cloudFixture(liveEvent?: LiveEventProgress) {
    let ledger = advanceQuests({ ...newQuestLedger(500), balance: 100,
      inventory: { ...createPaintInventory(), violet: 100 } }, 500, { kind: 'build', trackId: 'verified' })
    let revision = 1
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      let transaction: unknown
      if (String(url).endsWith('/events')) return new Response(JSON.stringify({ events: [], liveEvents: liveEvent ? [liveEvent] : [] }))
      if (liveEvent && new URL(String(url)).pathname.endsWith(`/events/${liveEvent.id}/claim`)) {
        const { rewardColor, rewardCount } = liveEvent.challenge
        ledger = { ...ledger, balance: ledger.balance + rewardCount, inventory: { ...ledger.inventory, [rewardColor]: ledger.inventory[rewardColor] + rewardCount } }
        revision++
        const sourceId = `event:${liveEvent.id}`
        liveEvent = { ...liveEvent, claimed: true }
        return new Response(JSON.stringify({ event: liveEvent,
          progress: { ledger, revision, ownedOutfits: [], legacyImported: true },
          transaction: { id: `paint:${sourceId}`, kind: 'paint-transaction', type: 'live-event-reward',
            schemaVersion: 1, economyVersion: 1, sequence: 3, sourceId, timestamp: 500, delta: { [rewardColor]: rewardCount } } }))
      }
      if (new URL(String(url)).pathname.endsWith('/paint')) {
        const body = JSON.parse(String(init?.body))
        const selection = selectCarPaint(ledger.paintGarage, ledger.inventory, body.car, body.choice)
        if (!selection || body.expectedRevision !== revision) return new Response('', { status: 409 })
        ledger = { ...ledger, paintGarage: selection.garage, inventory: selection.inventory, balance: paintTotal(selection.inventory) }
        revision++
      }
      if (new URL(String(url)).pathname.endsWith('/claim')) {
        const claim = JSON.parse(String(init?.body))
        ledger = claimQuestReward(ledger, 500, claim, () => 0)
        revision++
        const sourceId = `quest:${claim.period}:${claim.periodId}:${claim.reward}`
        transaction = { id: `paint:${sourceId}`, kind: 'paint-transaction', type: 'quest-reward', schemaVersion: 1,
          economyVersion: 1, sequence: 3, sourceId, timestamp: 500, delta: { cyan: 10 } }
      }
      return new Response(JSON.stringify({ userId: '1003',
        progress: { ledger, revision, ownedOutfits: [], legacyImported: true }, ...(transaction ? { transaction } : {}) }))
    })
    const cloud = new CloudProgressClient('https://game.example/api', {
      requestCredential: async () => 'token', clearCredentialState: async () => undefined,
    }, transport)
    const save = vi.fn(() => true)
    const localLedger = newQuestLedger(500)
    const quests = new QuestService({ load: () => localLedger, save })
    return { cloud, transport, quests, save, localLedger }
  }

  it('presents a settled unrevealed racer card only on the idle home screen', async () => {
    const { cloud, quests } = cloudFixture()
    const account = await cloud.signIn()
    const { controller } = setup(undefined, false, undefined, undefined, undefined, quests, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    const week = Date.UTC(2026, 10, 30) / 86400000
    vi.spyOn(cloud, 'snapshot').mockReturnValue({
      ...account, progress: { ...requireFixture(account.progress), racerCards: [
        { week, car: 'blue', rank: 3, entrants: 100, revealed: false },
      ] },
    })
    controller.connectivityChanged(false)
    expect(controller.snapshot().overlay.type).toBe('options')
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay).toEqual({ type: 'racer-reward', owner: account.userId, week })
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().overlay.type).toBe('none')
    controller.connectivityChanged(false)
    expect(controller.snapshot().overlay.type).toBe('none')
  })

  it('uses the cloud wallet in Garage and Quests, then disables rewards on explicit sign-out', async () => {
    const { cloud, transport, quests, save } = cloudFixture()
    await cloud.signIn()
    const { controller, feedback } = setup(undefined, false, undefined, undefined, undefined, quests, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.readOnly).toBe(false))
    expect(controller.snapshot().quests?.source).toBe('cloud')
    expect(controller.snapshot().quests?.ledger.balance).toBe(100)
    controller.dispatch({ type: 'select-car-paint', car: 'blue', paint: 'violet' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.ledger.paintGarage?.blue?.equipped).toBe('violet'))
    expect(controller.snapshot().quests?.ledger.balance).toBe(70)
    expect(feedback.handle).toHaveBeenCalledOnce()
    expect(feedback.handle).toHaveBeenCalledWith({ type: 'ui', emphasis: 'normal', sound: 'paint' })
    expect(save).not.toHaveBeenCalled()
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'open-quests' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.readOnly).toBe(false))
    const periodId = requireFixture(controller.snapshot().quests).ledger.daily.id
    controller.dispatch({ type: 'claim-quest', claim: { period: 'daily', periodId, reward: 'build' } })
    await waitForUpdate(() => expect(controller.snapshot().quests?.ledger.daily.claimed).toContain('build'))
    expect(controller.snapshot().questRedemption).toEqual([{ color: 'cyan', count: 10 }])
    expect(transport.mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith('/claim'))).toHaveLength(1)
    expect(save).not.toHaveBeenCalled()
    await cloud.signOut()
    controller.dispatch({ type: 'close-overlay' })
    expect(controller.snapshot().quests).toBeUndefined()
  })

  it('opens the live challenge from Inbox and presents only its committed exact paint receipt', async () => {
    const event: LiveEventProgress = { id: '12345678-1234-4234-8234-123456789abc', title: 'Red Fury', startsAt: 500,
      challenge: { objective: 'finish', car: 'red', target: 10, durationHours: 72, rewardColor: 'gold', rewardCount: 1 },
      count: 10, claimed: false }
    const { cloud, transport, quests, save } = cloudFixture(event)
    await cloud.signIn()
    const { controller } = setup(undefined, false, undefined, undefined, undefined, quests, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-inbox' })
    controller.dispatch({ type: 'open-inbox-action', action: { kind: 'view-quests' } })
    expect(controller.snapshot().overlay.type).toBe('quests')
    await waitForUpdate(() => expect(controller.snapshot().quests).toMatchObject({ liveEvents: [event], readOnly: false }))
    controller.dispatch({ type: 'claim-live-event', eventId: event.id })
    await waitForUpdate(() => expect(controller.snapshot().quests?.liveEvents?.[0]?.claimed).toBe(true))
    expect(controller.snapshot().questRedemption).toEqual([{ color: 'gold', count: 1 }])
    expect(controller.snapshot().quests?.ledger.inventory.gold).toBe(1)
    expect(transport.mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith(`/events/${event.id}/claim`))).toHaveLength(1)
    expect(save).not.toHaveBeenCalled()
  })

  it('renders the last confirmed shop equipment during network loss and clears it on sign-out', async () => {
    const { cloud, quests } = cloudFixture()
    const account = await cloud.signIn()
    const confirmed = requireFixture(account.progress)
    const shop = { coins: 0, owned: [{ car: 'blue', item: 'metallic' }], equipped: { blue: { finish: 'metallic' } } } as const
    const live = vi.spyOn(cloud, 'snapshot').mockReturnValue({ ...account, progress: { ...confirmed, shop } })
    let online = true
    const { controller } = setup(undefined, false, undefined, undefined, undefined, quests, cloud, undefined, () => online)
    onTestFinished(() => controller.destroy())
    expect(controller.snapshot().quests?.shop).toEqual(shop)
    expect(controller.snapshot().raceShopAppearances?.blue).toEqual({ car: 'blue', paint: 'factory', finish: 'metallic' })
    online = false
    controller.connectivityChanged()
    expect(controller.snapshot().quests).toBeUndefined()
    expect(controller.snapshot().raceShopAppearances?.blue.finish).toBe('metallic')
    live.mockRestore()
    await cloud.signOut()
    controller.connectivityChanged()
    expect(controller.snapshot().raceShopAppearances).toBeUndefined()
  })

  it('hides missions on network loss and rejects direct offline reward commands', async () => {
    const { cloud, transport, quests, save } = cloudFixture()
    await cloud.signIn()
    let online = true
    const { controller } = setup(undefined, false, undefined, undefined, undefined, quests, cloud, undefined, () => online)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-quests' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.readOnly).toBe(false))
    online = false
    controller.connectivityChanged()
    expect(controller.snapshot().quests).toBeUndefined()
    expect(controller.snapshot().overlay.type).toBe('none')
    const calls = transport.mock.calls.length
    controller.dispatch({ type: 'open-quests' })
    controller.dispatch({ type: 'claim-quest', claim: { period: 'daily', periodId: 0, reward: 'build' } })
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    controller.dispatch({ type: 'select-car-paint', car: 'blue', paint: 'violet' })
    expect(transport).toHaveBeenCalledTimes(calls)
    expect(save).not.toHaveBeenCalled()
  })

  it('does not debit local cans or fabricate a successful cloud paint after a rejected write', async () => {
    const { cloud, transport, quests, save } = cloudFixture()
    await cloud.signIn()
    const { controller, feedback } = setup(undefined, false, undefined, undefined, undefined, quests, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.readOnly).toBe(false))
    transport.mockResolvedValueOnce(new Response('', { status: 409 }))
    controller.dispatch({ type: 'select-car-paint', car: 'blue', paint: 'violet' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.error).toContain('409'))
    expect(controller.snapshot().quests?.ledger.balance).toBe(100)
    expect(controller.snapshot().quests?.readOnly).toBe(true)
    expect(feedback.handle).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('does not fall back to local earnings when the cloud activity queue is unavailable', async () => {
    const { cloud, transport, quests, save } = cloudFixture()
    await cloud.signIn()
    const { controller, raceSession } = setup(undefined, true, undefined, undefined, undefined, quests, cloud)
    onTestFinished(() => controller.destroy())
    controller.dispatch({ type: 'start-race' })
    advanceToFirstRaceTick(raceSession)
    expect(controller.snapshot().overlay.type).toBe('results')
    expect(controller.snapshot().quests?.ledger.daily.counts.finish).toBe(0)
    expect(save).not.toHaveBeenCalled()
    expect(transport).toHaveBeenCalledTimes(1)
  })
})


describe('startup cloud lifecycle', () => {
  function startupFixture(consent = true, needsSync?: () => boolean, now?: () => number) {
    let pendingCupWeek: number | undefined
    let remembered = '1001'
    const rewardResponse = () => Response.json({
      recovered: 0, failed: 0, sampled: 0, complete: true, pending: 0, pendingMore: false,
      audited: false, missingReceipts: null, missingOutfits: null, inventoryRevision: 1,
      currentQuestEntitlements: 0, completedSeasonal: 0, recent: [],
      ...(pendingCupWeek === undefined ? {} : { cupFinalization: { weeks: [pendingCupWeek], more: false } }),
    })
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('/rewards/reconcile')) {
        expect(init?.method).toBe('POST')
        return rewardResponse()
      }
      return Response.json({
        userId: '1001', trackBackupsAllowed: true, personalRecordsAllowed: true,
        progress: { ledger: newQuestLedger(500), revision: 1, ownedOutfits: [], legacyImported: false },
      })
    })
    const google = { requestCredential: vi.fn(async () => 'token'), requestAutomaticCredential: vi.fn(async () => 'token'),
      clearCredentialState: async () => undefined }
    const cloud = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered: { read: () => remembered, write: id => { remembered = id; return true }, clear: () => { remembered = ''; return true } }, httpOptions: { sleep: async () => undefined } })
    const sync = vi.fn<PersonalSync['sync']>(async (_explicit, _recover, _signal, report) => {
      report?.(0, 'Checking tracks')
      report?.(.5, 'Checking records')
      report?.(.8, 'Checking ghosts')
      return 'Cloud sync: 0 uploaded, 0 restored.'
    })
    const personalSync = { enabled: () => consent, sync, ...(needsSync ? { needsSync } : {}) }
    const quests = new QuestService({ load: () => newQuestLedger(500), save: () => true })
    return { ...setup(undefined, false, undefined, undefined, undefined, quests, cloud, personalSync, undefined, now ? { now } : {}), transport, cloud, sync, google, setPendingCupWeek: (week: number | undefined) => { pendingCupWeek = week } }
  }

  it('makes the inventory available at boot without listing personal files and syncs once after entry', async () => {
    const { controller, cloud, transport, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    expect(cloud.snapshot()?.progress?.revision).toBe(1)
    expect(controller.snapshot().quests?.readOnly).toBe(false)
    expect(sync).not.toHaveBeenCalled()
    expect(transport).toHaveBeenCalledTimes(1)
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo().lastResult).toBe('Cloud sync: 0 uploaded, 0 restored.'))
    expect(sync).toHaveBeenCalledOnce()
    expect(transport).toHaveBeenCalledTimes(2)
    expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/rewards/reconcile'))).toHaveLength(1)
    expect(controller.cloudSyncInfo().rewardIntegrity).toMatchObject({ recovered: 0, pending: 0 })
    expect(controller.cloudSyncInfo().phaseDurationsMs).toMatchObject({ account: 0, quests: 0, rewards: 0, library: 0, tracks: 0, records: 0, ghosts: 0 })
    expect(controller.cloudSyncInfo().lastError).toBeNull()
  })

  it('skips clean home re-entry but synchronizes when local changes are pending', async () => {
    let dirty = false
    const { controller, sync, transport } = startupFixture(true, () => dirty)
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo()).toMatchObject({ busy: false, lastResult: 'Cloud sync: 0 uploaded, 0 restored.' }))
    const calls = transport.mock.calls.length
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'go-home' })
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.snapshot().mode).toBe('home')
    expect(sync).toHaveBeenCalledOnce()
    expect(transport).toHaveBeenCalledTimes(calls)
    dirty = true
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'go-home' })
    await waitForUpdate(() => expect(sync).toHaveBeenCalledTimes(2))
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
  })

  it('keeps deferred sync pending until the player leaves Options', async () => {
    const { controller, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.requestStartupFollowup()
    expect(controller.cloudSyncInfo().startupFollowupPending).toBe(true)
    expect(sync).not.toHaveBeenCalled()
    controller.dispatch({ type: 'close-overlay' })
    await waitForUpdate(() => expect(sync).toHaveBeenCalledOnce())
    expect(controller.cloudSyncInfo().startupFollowupPending).toBe(false)
  })

  it('reconciles rewards independently of personal backup consent', async () => {
    const { controller, sync, transport } = startupFixture(false)
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    expect(sync).not.toHaveBeenCalled()
    expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/rewards/reconcile'))).toHaveLength(1)
    expect(controller.cloudSyncInfo().rewardIntegrity).toMatchObject({ pending: 0 })
  })

  it('automatically revisits finalizing Cup rewards and stops when the server clears them', async () => {
    const { controller, transport, setPendingCupWeek } = startupFixture(false)
    try {
      await controller.syncStartupCloud(new AbortController().signal, vi.fn())
      vi.useFakeTimers()
      const retryAt = Date.now() + 60_000
      setPendingCupWeek(PODIUM_CUP_START)
      controller.requestStartupFollowup()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.cloudSyncInfo()).toMatchObject({
        busy: false, lastError: null, startupFollowupPending: true, nextRetryAt: retryAt,
        rewardIntegrity: { cupFinalization: { weeks: [PODIUM_CUP_START], more: false } },
      })
      const rewardCalls = () => transport.mock.calls.filter(([url]) => String(url).endsWith('/rewards/reconcile')).length
      expect(rewardCalls()).toBe(1)
      setPendingCupWeek(undefined)
      await vi.advanceTimersByTimeAsync(59_999)
      expect(rewardCalls()).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(rewardCalls()).toBe(2)
      expect(controller.cloudSyncInfo()).toMatchObject({ busy: false, lastError: null, startupFollowupPending: false, nextRetryAt: null })
      expect(controller.cloudSyncInfo().rewardIntegrity?.cupFinalization).toBeUndefined()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(rewardCalls()).toBe(2)
    } finally {
      controller.destroy()
      vi.useRealTimers()
    }
  })

  it('uses account freshness on home entry and foreground when personal backups are disabled', async () => {
    const { controller, sync, transport } = startupFixture(false, () => false)
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo().rewardIntegrity).toMatchObject({ pending: 0 }))
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    const calls = transport.mock.calls.length
    controller.dispatch({ type: 'open-editor' })
    controller.dispatch({ type: 'go-home' })
    await Promise.resolve()
    controller.setCloudForeground(false)
    controller.setCloudForeground(true)
    controller.requestLifecycleFollowup()
    expect(controller.cloudSyncInfo().busy).toBe(false)
    expect(transport).toHaveBeenCalledTimes(calls)
    expect(sync).not.toHaveBeenCalled()
  })

  it('skips duplicate foreground requests but reconciles when the library changes or account freshness expires', async () => {
    let dirty = false
    let now = 500
    const { controller, sync, cloud } = startupFixture(true, () => dirty, () => now)
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo()).toMatchObject({ busy: false, lastResult: 'Cloud sync: 0 uploaded, 0 restored.' }))
    controller.setCloudForeground(false)
    controller.setCloudForeground(true)
    controller.requestLifecycleFollowup()
    expect(sync).toHaveBeenCalledOnce()
    dirty = true
    controller.requestLifecycleFollowup()
    controller.requestLifecycleFollowup()
    await waitForUpdate(() => expect(sync).toHaveBeenCalledTimes(2))
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    dirty = false
    vi.spyOn(cloud, 'needsRefresh').mockReturnValue(false)
    now += 5 * 60_000 - 1
    controller.requestLifecycleFollowup()
    expect(sync).toHaveBeenCalledTimes(2)
    now++
    controller.requestLifecycleFollowup()
    await waitForUpdate(() => expect(sync).toHaveBeenCalledTimes(3))
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
  })

  it('does not reconcile rewards during inventory-only navigation', async () => {
    const { controller, transport, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    controller.dispatch({ type: 'open-quests' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.readOnly).toBe(false))
    expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/rewards/reconcile'))).toHaveLength(0)
    expect(sync).not.toHaveBeenCalled()
    controller.dispatch({ type: 'close-overlay' })
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo().rewardIntegrity).toMatchObject({ pending: 0 }))
    expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/rewards/reconcile'))).toHaveLength(1)
  })

  it('keeps navigation prompt-free after a rejected token and clears recovered account errors', async () => {
    const { controller, transport, cloud, google } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    transport.mockResolvedValueOnce(new Response('', { status: 401 }))
    controller.dispatch({ type: 'open-quests' })
    await waitForUpdate(() => expect(controller.cloudSyncInfo().errorPhase).toBe('account'))
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
    expect(controller.snapshot().quests).toBeUndefined()
    await cloud.reconnect()
    controller.dispatch({ type: 'close-overlay' })
    controller.dispatch({ type: 'open-quests' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.readOnly).toBe(false))
    expect(controller.cloudSyncInfo().lastError).toBeNull()
    expect(controller.cloudSyncInfo().errorPhase).toBeNull()
    expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  })

  it('keeps a real library failure visible after successful inventory-only navigation', async () => {
    const { controller, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    sync.mockRejectedValueOnce(new Error('Backup upload failed'))
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo().lastError).toBe('Backup upload failed'))
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    controller.dispatch({ type: 'open-quests' })
    await waitForUpdate(() => expect(controller.snapshot().quests?.readOnly).toBe(false))
    expect(controller.cloudSyncInfo().lastError).toBe('Backup upload failed')
    expect(controller.cloudSyncInfo().errorPhase).toBe('library')
  })

  it('recovers a transient startup account failure within the HTTP retry budget', async () => {
    const { controller, transport, cloud, google, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    transport.mockResolvedValueOnce(new Response('', { status: 503 }))
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    expect(transport).toHaveBeenCalledTimes(2)
    expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
    expect(cloud.snapshot()?.progress?.revision).toBe(1)
    expect(controller.cloudSyncInfo().lastError).toBeNull()
    expect(sync).not.toHaveBeenCalled()
  })

  it('retries a failed startup account connection automatically on entry after exhausting HTTP retries', async () => {
    const { controller, transport, sync, google } = startupFixture()
    onTestFinished(() => controller.destroy())
    for (let attempt = 0; attempt < 3; attempt++) transport.mockResolvedValueOnce(new Response('', { status: 503 }))
    await expect(controller.syncStartupCloud(new AbortController().signal, vi.fn())).rejects.toThrow('503')
    expect(transport).toHaveBeenCalledTimes(3)
    expect(sync).not.toHaveBeenCalled()
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo().lastResult).toContain('0 uploaded'))
    expect(transport).toHaveBeenCalledTimes(5)
    expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
    expect(sync).toHaveBeenCalledOnce()
    expect(controller.cloudSyncInfo().lastError).toBeNull()
  })
  it('coalesces overlapping automatic sync requests into one follow-up pass', async () => {
    const { controller, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    let release: (() => void) | undefined
    sync.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve('Cloud sync: 0 uploaded, 0 restored.') }))
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(sync).toHaveBeenCalledOnce())
    controller.requestStartupFollowup()
    controller.requestStartupFollowup()
    expect(controller.cloudSyncInfo().startupFollowupPending).toBe(true)
    expect(sync).toHaveBeenCalledOnce()
    release?.()
    await waitForUpdate(() => expect(sync).toHaveBeenCalledTimes(2))
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    expect(controller.cloudSyncInfo().startupFollowupPending).toBe(false)
  })

  it('honors a long Retry-After and defers library retries while backgrounded', async () => {
    const { controller, sync } = startupFixture()
    try {
      await controller.syncStartupCloud(new AbortController().signal, vi.fn())
      vi.useFakeTimers()
      const retryAt = Date.now() + 60_000
      sync.mockRejectedValueOnce(new CloudHttpError('throttled', 429, retryAt))
      controller.requestStartupFollowup()
      await vi.advanceTimersByTimeAsync(0)
      expect(sync).toHaveBeenCalledOnce()
      expect(controller.cloudSyncInfo()).toMatchObject({ startupFollowupPending: true, nextRetryAt: retryAt, busy: false })
      await vi.advanceTimersByTimeAsync(59_999)
      expect(sync).toHaveBeenCalledOnce()
      controller.setCloudForeground(false)
      await vi.advanceTimersByTimeAsync(1000)
      expect(sync).toHaveBeenCalledOnce()
      controller.setCloudForeground(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(sync).toHaveBeenCalledTimes(2)
      expect(controller.cloudSyncInfo().lastError).toBeNull()
    } finally { controller.destroy(); vi.useRealTimers() }
  })

  it('cancels a background library pass when navigation takes ownership and resumes on home', async () => {
    const { controller, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    sync.mockImplementationOnce((_explicit, _recover, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(sync).toHaveBeenCalledOnce())
    const signal = sync.mock.calls[0]?.[2]
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    expect(signal?.aborted).toBe(true)
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    expect(controller.cloudSyncInfo().startupFollowupPending).toBe(true)
    expect(controller.cloudSyncInfo()).toMatchObject({ lastError: null, errorPhase: null, lastPause: { phase: 'library', reason: 'navigation' } })
    controller.dispatch({ type: 'close-overlay' })
    await waitForUpdate(() => expect(sync).toHaveBeenCalledTimes(2))
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    expect(controller.cloudSyncInfo().lastError).toBeNull()
  })

  it('preserves a genuine library error when a later inventory refresh is paused by navigation', async () => {
    const { controller, sync, cloud, transport } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    sync.mockRejectedValueOnce(new Error('Backup upload failed'))
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo()).toMatchObject({ busy: false, lastError: 'Backup upload failed' }))
    vi.spyOn(cloud, 'needsRefresh').mockReturnValue(true)
    transport.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
      const signal = init?.signal
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    controller.requestStartupFollowup()
    await waitForUpdate(() => expect(controller.cloudSyncInfo().phase).toBe('account'))
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    await waitForUpdate(() => expect(controller.cloudSyncInfo().busy).toBe(false))
    expect(controller.cloudSyncInfo()).toMatchObject({ lastError: 'Backup upload failed', errorPhase: 'library',
      lastPause: { phase: 'account', reason: 'navigation' }, startupFollowupPending: true })
    controller.dispatch({ type: 'close-overlay' })
    await waitForUpdate(() => expect(controller.cloudSyncInfo()).toMatchObject({ busy: false, lastError: null, startupFollowupPending: false }))
    expect(sync).toHaveBeenCalledTimes(2)
  })

  it('discards deferred work after logout instead of starting a sync for another account', async () => {
    const { controller, cloud, sync } = startupFixture()
    onTestFinished(() => controller.destroy())
    await controller.syncStartupCloud(new AbortController().signal, vi.fn())
    controller.setCloudForeground(false)
    controller.requestStartupFollowup()
    expect(controller.cloudSyncInfo().startupFollowupPending).toBe(true)
    await cloud.signOut()
    controller.setCloudForeground(true)
    expect(controller.cloudSyncInfo().startupFollowupPending).toBe(false)
    expect(sync).not.toHaveBeenCalled()
  })

})


it('does not change a connected local name when the cloud reservation conflicts', async () => {
  const reservePlayerName = vi.fn(async () => { throw new CloudHttpError('conflict', 409) })
  const cloud = { snapshot: () => ({ userId: '111' }), reservePlayerName } as unknown as CloudProgressPort
  const { controller, preferencesStore } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud)
  try {
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'open-player-name' })
    const before = controller.snapshot().preferences.displayName
    controller.dispatch({ type: 'set-player-name', name: 'Taken Name' })
    await waitForUpdate(() => expect(controller.snapshot().notice).toContain('already taken'))
    expect(reservePlayerName).toHaveBeenCalledWith('Taken Name')
    expect(controller.snapshot().preferences.displayName).toBe(before)
    expect(controller.snapshot().overlay).toMatchObject({ type: 'player-name', draft: 'Taken Name' })
    expect(preferencesStore.save).not.toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Taken Name' }))
  } finally { controller.destroy() }
})

it('claims an existing local player name on Home entry without prompting or changing it', async () => {
  const ensurePlayerName = vi.fn(async () => 'Fwenk')
  const cloud = { snapshot: () => ({ userId: '111' }), ensurePlayerName } as unknown as CloudProgressPort
  const { controller, preferencesStore } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud, undefined, undefined, { displayName: 'Fwenk' })
  try {
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'close-overlay' })
    await waitForUpdate(() => expect(ensurePlayerName).toHaveBeenCalledExactlyOnceWith('Fwenk'))
    await Promise.resolve()
    expect(controller.snapshot().overlay.type).toBe('none')
    expect(preferencesStore.save).not.toHaveBeenCalled()
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'close-overlay' })
    await Promise.resolve()
    expect(ensurePlayerName).toHaveBeenCalledTimes(1)
  } finally { controller.destroy() }
})

it('prompts an already signed-in player only when their local name conflicts', async () => {
  const ensurePlayerName = vi.fn(async () => { throw new CloudHttpError('conflict', 409) })
  const cloud = { snapshot: () => ({ userId: '111' }), ensurePlayerName } as unknown as CloudProgressPort
  const { controller, preferencesStore } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud, undefined, undefined, { displayName: 'Fwenk' })
  try {
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'close-overlay' })
    await waitForUpdate(() => expect(controller.snapshot().overlay).toMatchObject({ type: 'player-name', draft: 'Fwenk' }))
    expect(controller.snapshot().notice).toContain('already taken')
    expect(preferencesStore.save).not.toHaveBeenCalled()
  } finally { controller.destroy() }
})

it('does not apply a previous account name after an account switch', async () => {
  let owner = '111'
  let finish: (name: string) => void = () => undefined
  const ensurePlayerName = vi.fn().mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve })).mockResolvedValue('Fwenk')
  const cloud = { snapshot: () => ({ userId: owner }), ensurePlayerName } as unknown as CloudProgressPort
  const { controller, preferencesStore } = setup(undefined, false, undefined, undefined, undefined, undefined, cloud, undefined, undefined, { displayName: 'Fwenk' })
  try {
    controller.dispatch({ type: 'open-options', returnTo: 'home' })
    controller.dispatch({ type: 'close-overlay' })
    await waitForUpdate(() => expect(ensurePlayerName).toHaveBeenCalledTimes(1))
    owner = '222'
    finish('Previous Account')
    await waitForUpdate(() => expect(ensurePlayerName).toHaveBeenCalledTimes(2))
    expect(controller.snapshot().preferences.displayName).toBe('Fwenk')
    expect(preferencesStore.save).not.toHaveBeenCalled()
  } finally { controller.destroy() }
})

it('prepares the published car and starts a downloaded Cup course without importing it into the player library', async () => {
  const now = Date.UTC(2026, 11, 14)
  const week = now / 86400000
  const ids = ['a', 'b', 'c'].map(letter => `official-event-${letter.repeat(64)}`)
  const id = requireFixture(ids[0])
  const first = requireFixture(CUP_CIRCUITS[0]).track
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, revision: 'b'.repeat(64), source: 'published',
    snapshot: { ...weeklyCup(week), car: 'green', title: 'Remote Cup', reward: 'green:world-cup-racer',
      podiumReward: 'green:podium-racer', trackIds: ids } }
  let releaseDownloads: () => void = () => undefined
  const downloadsReady = new Promise<void>(resolve => { releaseDownloads = resolve })
  const download = vi.fn(async (_week: number, _revision: string, trackId: string) => {
    await downloadsReady
    const content = JSON.stringify(freezeCupCourse(first, trackId))
    return { trackId, content, contentDigest: await personalHash(content) }
  })
  const resolveConfiguration = vi.fn(async () => configuration)
  const cloud = { snapshot: () => ({ userId: '123', progress: null }),
    weeklyCupConfiguration: resolveConfiguration, weeklyCupCourse: download, weeklyLeaderGhost: async () => null,
    cupRank: async () => ({ ranking: CUP_RANKING, rank: 1 }) } as unknown as CloudProgressPort
  const { controller, raceSession, trackStore } = setupWeeklyCup(cloud, () => now, true)
  try {
    controller.preloadWeeklyCup()
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({
      status: 'ready', configuration, courses: [], courseStatus: 'loading', rank: 1,
    }))
    expect(download).toHaveBeenCalledTimes(3)
    controller.dispatch({ type: 'open-cup' })
    expect(controller.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready', rank: 1 })
    expect(resolveConfiguration).toHaveBeenCalledOnce()
    releaseDownloads()
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({
      status: 'ready', courses: ids.map(trackId => expect.objectContaining({ id: trackId })),
    }))
    controller.dispatch({ type: 'cup-navigate', view: 'weekly' })
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready' }))
    controller.dispatch({ type: 'cup-refresh-weekly' })
    controller.dispatch({ type: 'prepare-weekly-cup', week })
    await waitForUpdate(() => expect(controller.snapshot().overlay).toMatchObject({ type: 'garage', car: 'green' }))
    controller.dispatch({ type: 'start-weekly-cup', week })
    await waitForUpdate(() => expect(controller.snapshot().mode).toBe('race'))
    expect(controller.snapshot().cup).toMatchObject({ weeklyConfiguration: configuration, weeklyRevision: configuration.revision })
    expect(raceSession.snapshot().track?.id).toBe(id)
    expect(raceSession.snapshot().setup?.car).toBe('green')
    expect(trackStore.find(asTrackId(id))).toBeUndefined()
    expect(download).toHaveBeenCalledTimes(3)
  } finally { controller.destroy() }
})

it('requires the player to prepare again if the Cup changes while the garage is open', async () => {
  const now = Date.UTC(2026, 11, 14)
  const week = now / 86400000
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'bundled', snapshot: weeklyCup(week) }
  const resolve = vi.fn(async () => configuration)
  const leader = vi.fn(async () => null)
  const cloud = { snapshot: () => ({ userId: '123', progress: null }), weeklyCupConfiguration: resolve, weeklyLeaderGhost: leader } as unknown as CloudProgressPort
  const { controller, raceSession } = setupWeeklyCup(cloud, () => now)
  try {
    controller.dispatch({ type: 'open-cup' })
    controller.dispatch({ type: 'prepare-weekly-cup', week })
    await waitForUpdate(() => expect(controller.snapshot().overlay.type).toBe('garage'))
    resolve.mockResolvedValue({ ...configuration, revision: 'b'.repeat(64) })
    controller.dispatch({ type: 'start-weekly-cup', week })
    await waitForUpdate(() => expect(controller.snapshot().notice).toContain('Weekly Cup changed'))
    expect(raceSession.start).not.toHaveBeenCalled()
    expect(leader).not.toHaveBeenCalled()
  } finally { controller.destroy() }
})

it('refreshes the displayed racer assignment without changing the competitive Cup revision', async () => {
  const now = Date.UTC(2026, 11, 14)
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: weeklyCup(now / 86400000) }
  const assigned: WeeklyCupConfiguration = { ...configuration, racerReward: {
    id: 'precision-driver', label: 'Precision Driver', revision: 'b'.repeat(64), avatar: { car: 'blue', rarity: 'Common' },
  } }
  const resolve = vi.fn(async () => configuration)
  const cloud = { snapshot: () => ({ userId: '123', progress: null }), currentWeeklyCupConfiguration: resolve } as unknown as CloudProgressPort
  const { controller } = setupWeeklyCup(cloud, () => now)
  try {
    controller.dispatch({ type: 'open-cup' })
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({ configuration }))
    resolve.mockResolvedValue(assigned)
    controller.dispatch({ type: 'cup-refresh-weekly' })
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({ configuration: assigned }))
  } finally { controller.destroy() }
})

it('invalidates cached Cup data on revision change and cancels an old rank read at rollover', async () => {
  let now = Date.UTC(2026, 11, 14)
  const week = now / 86400000
  const configuration: WeeklyCupConfiguration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: weeklyCup(week) }
  const revised = { ...configuration, revision: 'b'.repeat(64) }
  const next = { ...configuration, revision: 'c'.repeat(64), snapshot: weeklyCup(week + 7) }
  const values = new Map<string, string>()
  const storage = {
    get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string) => { values.set(key, value); return true },
    remove: vi.fn((key: string) => { values.delete(key); return true }),
  }
  const cache = new WeeklyCupMenuCache(storage)
  cache.write('123', configuration)
  const resolveConfiguration = vi.fn(async () => configuration)
  let finishOldRank: (rank: { ranking: typeof CUP_RANKING; rank: number }) => void = () => undefined
  const oldRank = new Promise<{ ranking: typeof CUP_RANKING; rank: number }>(resolve => { finishOldRank = resolve })
  const cupRank = vi.fn(async (_board: string, _difficulty: string, _signal: AbortSignal, _week: number) => ({ ranking: CUP_RANKING, rank: 1 }))
    .mockResolvedValueOnce({ ranking: CUP_RANKING, rank: 1 })
    .mockReturnValueOnce(oldRank)
    .mockResolvedValueOnce({ ranking: CUP_RANKING, rank: 3 })
  const cloud = { snapshot: () => ({ userId: '123', progress: null }), currentWeeklyCupConfiguration: resolveConfiguration,
    weeklyCupConfiguration: resolveConfiguration, cupRank } as unknown as CloudProgressPort
  const { controller } = setupWeeklyCup(cloud, () => now, false, storage)
  try {
    controller.preloadWeeklyCup()
    expect(controller.snapshot().weeklyCupMenu).toMatchObject({ status: 'ready', configuration })
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({ rank: 1 }))
    controller.dispatch({ type: 'open-cup' })
    resolveConfiguration.mockResolvedValue(revised)
    controller.dispatch({ type: 'cup-refresh-weekly' })
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({ configuration: revised, rank: 'loading' }))
    expect(cache.read('123', now)).toEqual(revised)
    expect(storage.remove).toHaveBeenCalledOnce()
    const pendingSignal = requireFixture(cupRank.mock.calls[1]?.[2])
    resolveConfiguration.mockResolvedValue(next)
    now = next.snapshot.startsAt
    controller.dispatch({ type: 'cup-refresh-weekly' })
    expect(pendingSignal.aborted).toBe(true)
    await waitForUpdate(() => expect(controller.snapshot().weeklyCupMenu).toMatchObject({ configuration: next, rank: 3 }))
    expect(cache.read('123', now)).toEqual(next)
    expect(storage.remove).toHaveBeenCalledTimes(2)
    finishOldRank({ ranking: CUP_RANKING, rank: 99 })
    await Promise.resolve()
    expect(controller.snapshot().weeklyCupMenu).toMatchObject({ week: week + 7, rank: 3 })
  } finally { controller.destroy() }
})

describe('owner skin test drives', () => {
  const trial = { type: 'test-drive-skin', skin: `studio:red:firebird@${'a'.repeat(64)}`, car: 'red' } as const

  function createTrial() {
    const account = { userId: 'owner', cupPracticeAllowed: true, progress: { ledger: newQuestLedger(500), ownedOutfits: [] } }
    const cloud = { snapshot: () => account, refresh: async () => account } as unknown as CloudProgressPort
    const saveLastRace = vi.fn(() => true)
    const game = setup(undefined, true, undefined, undefined, undefined, undefined, cloud, undefined, undefined, { saveLastRace })
    onTestFinished(() => game.controller.destroy())
    return { ...game, saveLastRace, account }
  }

  it('uses the skin trial car’s saved tuning without changing the selected car', () => {
    const { controller, raceSession } = createTrial()
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    controller.dispatch({ type: 'save-player-builds', car: 'red', builds: garageBuilds })
    controller.dispatch(trial)
    expect(controller.snapshot().preferences.car).toBe('blue')
    expectRaceTuning(raceSession.snapshot(), 'red', raceTuning(garageBuilds.red))
  })

  it('rejects stale commands, mismatched cars and revoked permissions', () => {
    const { controller, account } = createTrial()
    controller.dispatch(trial)
    expect(controller.snapshot().mode).toBe('home')
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    controller.dispatch({ ...trial, car: 'blue' })
    expect(controller.snapshot().overlay.type).toBe('garage')
    account.cupPracticeAllowed = false
    controller.dispatch(trial)
    expect(controller.snapshot().mode).toBe('home')
  })

  it('cannot restart a test drive after the owner loses permission', () => {
    const { controller, raceSession, account } = createTrial()
    controller.dispatch({ type: 'open-garage', returnTo: 'home' })
    controller.dispatch(trial)
    controller.dispatch({ type: 'pause-race' })
    const run = raceSession.snapshot().runId
    account.cupPracticeAllowed = false
    controller.dispatch({ type: 'restart-race' })
    expect(controller.snapshot()).toMatchObject({ paused: true, notice: 'Test drive access has expired.' })
    expect(raceSession.snapshot().runId).toBe(run)
  })

  it.each(['home', 'race-setup'] as const)('isolates %s starts, finishes and retries from normal racing', returnTo => {
    const { controller, scoreStore, raceSession, preferencesStore, saveLastRace } = createTrial()
    if (returnTo === 'race-setup') {
      controller.dispatch({ type: 'select-track-for-race', id: asTrackId('starter') })
      controller.dispatch({ type: 'set-race-lighting', lighting: 'night' })
    }
    const before = controller.snapshot()
    controller.dispatch({ type: 'open-garage', returnTo })
    controller.dispatch(trial)
    expect(controller.snapshot().mode).toBe('race')
    expect(raceSession.snapshot().setup).toMatchObject({ car: 'red', mode: 'normal', skinTrial: trial.skin })
    if (returnTo === 'race-setup') expect(raceSession.snapshot().setup?.lighting).toBe('night')
    controller.dispatch({ type: 'pause-race' })
    controller.dispatch({ type: 'open-garage', returnTo: 'pause' })
    expect(controller.snapshot().overlay.type).toBe('pause')
    controller.dispatch({ type: 'restart-race' })
    expect(raceSession.snapshot().setup?.skinTrial).toBe(trial.skin)
    advanceToFirstRaceTick(raceSession)
    expect(raceSession.snapshot().result?.practiceOnly).toBe(true)
    controller.dispatch({ type: 'open-track-share', track: requireFixture(before.currentTrack) })
    controller.dispatch({ type: 'start-race' })
    controller.dispatch({ type: 'race-again' })
    controller.dispatch({ type: 'swap-car-and-retry', car: 'blue' })
    controller.dispatch({ type: 'open-garage', returnTo: 'results' })
    expect(controller.snapshot().overlay.type).toBe('results')
    expect(controller.snapshot().newTimeMedal).toBeNull()
    expect(scoreStore.record).not.toHaveBeenCalled()
    expect(preferencesStore.save).not.toHaveBeenCalled()
    expect(saveLastRace).not.toHaveBeenCalled()
    controller.dispatch({ type: 'go-home' })
    expect(controller.snapshot().preferences).toBe(before.preferences)
    expect(controller.snapshot().currentTrack).toBe(before.currentTrack)
    controller.dispatch({ type: 'start-race' })
    expect(raceSession.snapshot().setup?.skinTrial).toBeUndefined()
    expect(saveLastRace).toHaveBeenCalledOnce()
  })
})
