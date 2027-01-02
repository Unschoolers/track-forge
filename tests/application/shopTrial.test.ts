import { expectRaceTuning, raceTuning } from '../fixtures/garageTuningContract'
import type { ShopClient } from '@/application/progression/shopClient'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import { handleBackground } from '@/application/backgroundLifecycle'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { Preferences, TrackStore } from '@/application/ports/storage'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { RaceSession } from '@/application/race/raceSession'
import { shopTrialAvailable } from '@/application/race/shopTrial'
import { SHOP_TRIAL_TRACK } from '@/application/race/shopTrialTrack'
import { asTrackId } from '@/domain/model'
import { newQuestLedger } from '@/domain/progression/quests'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { DriverInput, RaceState } from '@/domain/race/raceState'
import { DEFAULT_PLAYER_BUILDS, transferPlayerStatPoint, type PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'

const original = createStarterTrack(asTrackId('player-circuit'), 1)
const appearance = { car: 'blue', paint: 'factory', finish: 'metallic' } satisfies ShopAppearance
const input: DriverInput = { steering: 0, throttle: 1, braking: false }
const preference: Preferences = {
  car: 'red', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
}

function finishSecondTick(state: RaceState) {
  const advanced = { ...state, tick: state.tick + 1 }
  if (advanced.tick < 2) return { state: advanced, events: [] }
  return { state: { ...advanced, phase: 'finished' as const, vehicles: advanced.vehicles.map(vehicle =>
    vehicle.player ? { ...vehicle, finishedAt: 1 } : vehicle) }, events: [] }
}

function setup(guest = false, shop?: ShopClient, isOnline?: () => boolean) {
  let epoch = 4
  let nearbyPhase = 'idle'
  const account: CloudAccount = { userId: 'driver', accountKind: shop ? 'guest' : 'registered', progress: {
    driverProgress: { totalXp: 0, mastery: {} },
    ledger: { ...newQuestLedger(0), paintGarage: { red: { owned: ['gold'], equipped: 'factory' } } },
    equippedOutfits: {}, ownedOutfits: [], revision: 1, legacyImported: true,
  } }
  const startCareerRace = vi.fn()
  const finishCareerRace = vi.fn()
  const recordActivity = vi.fn()
  const cloud = { snapshot: () => account, accountEpoch: () => epoch, shop, startCareerRace, finishCareerRace, recordActivity } as unknown as CloudProgressPort
  const storageWrite = vi.fn(() => true)
  const storage = { get: () => null, set: storageWrite, remove: vi.fn(() => true) }
  const activity = new CloudActivityQueue(storage)
  const trackStore: TrackStore = {
    list: () => [original], find: id => id === original.id ? original : undefined,
    save: vi.fn(() => true), remove: vi.fn(() => true),
  }
  const scores = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghost = { load: vi.fn(() => null), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const feedback = { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() }
  const drivingTicks = vi.fn()
  const savePreference = vi.fn(() => true)
  const saveLastRace = vi.fn(() => true)
  const geometry = new TrackGeometryService()
  const race = new RaceSession({ geometry, scoreStore: scores, ghostStore: ghost, drivingTicks, feedback,
    random: { next: () => 0.5 }, step: finishSecondTick })
  const nearby = { snapshot: () => ({ phase: nearbyPhase }), setIdentity: vi.fn(), setDisplayName: vi.fn(),
    close: vi.fn(), destroy: vi.fn(), subscribe: () => () => undefined, onStart: () => () => undefined,
    onCountdown: () => () => undefined } as unknown as NearbyRace
  const app = new AppController({ ...(guest ? {} : { cloudProgress: cloud }), cloudActivityQueue: activity, careerDiagnosticStorage: storage,
    geometry, trackStore, scoreStore: scores, raceSession: race, nearby, ...(isOnline ? { isOnline } : {}),
    preferencesStore: { load: () => preference, save: savePreference },
    lastRaceStore: { save: saveLastRace, load: () => null }, createTrackId: () => asTrackId('new'), now: () => 1000 })
  onTestFinished(() => app.destroy())
  app.setCloudForeground(false)
  const start = (paint: ShopAppearance = appearance, draft?: PlayerBuilds) =>
    app.dispatch({ type: 'test-drive-shop', appearance: paint, accountEpoch: guest ? undefined : epoch, ...(draft ? { draft } : {}) })
  const putInLobby = () => { nearbyPhase = 'lobby' }
  const changeEpoch = () => { epoch += 1 }
  const writes = [savePreference, saveLastRace, scores.record, ghost.record, storageWrite, startCareerRace, finishCareerRace, recordActivity, drivingTicks, trackStore.save]
  return { app, race, geometry, start, writes, ghost, putInLobby, changeEpoch }
}

describe('public Garage test drive', () => {
  it('validates the bundled circuit and returns the exact Race Setup path and build draft after one solo lap', () => {
    const { app, race, geometry, start, writes, ghost } = setup()
    app.dispatch({ type: 'open-track-library', purpose: 'edit' })
    app.dispatch({ type: 'select-track-for-race', id: original.id })
    app.dispatch({ type: 'set-race-lighting', lighting: 'night' })
    app.dispatch({ type: 'open-garage', returnTo: 'race-setup' })
    expect(shopTrialAvailable(app.snapshot())).toBe(true)
    const before = app.snapshot()
    const draft = { ...DEFAULT_PLAYER_BUILDS, blue: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.blue, 'speed', 'braking') }
    const { path } = geometry.get(SHOP_TRIAL_TRACK)
    expect(validateTrack(SHOP_TRIAL_TRACK, path.totalLength, path).ready).toBe(true)
    start(appearance, draft)
    expect(race.snapshot()).toMatchObject({ track: SHOP_TRIAL_TRACK, setup: { laps: 1, mode: 'time-trial', shopTrial: appearance, lighting: 'night' },
      state: { vehicles: [expect.objectContaining({ player: true })] } })
    expectRaceTuning(race.snapshot(), 'blue', raceTuning(draft.blue))
    expect(race.ghostTime(SHOP_TRIAL_TRACK, { ...race.snapshot().setup, car: 'blue', difficulty: 'normal', laps: 1, shopTrial: appearance })).toBeNull()
    race.advance(4, input)
    expect(race.snapshot().state).toBeNull()
    expect(app.snapshot()).toMatchObject({ mode: 'home', currentTrack: original, editor: before.editor, preferences: before.preferences,
      overlay: { type: 'garage', draft, car: 'blue', restoreShop: appearance } })
    expect(ghost.load).not.toHaveBeenCalled()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot()).toMatchObject({ raceLighting: 'night', overlay: { type: 'race-setup', returnTo: { type: 'track-library', purpose: 'edit' } } })
  })

  it('returns from the Shop to its origin and keeps a Garage draft after a drive', () => {
    const { app, start } = setup()
    app.dispatch({ type: 'open-shop' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', shop: 'home' })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay.type).toBe('none')
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    const draft = { ...DEFAULT_PLAYER_BUILDS, blue: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.blue, 'speed', 'braking') }
    app.dispatch({ type: 'open-shop', car: 'blue', draft, exchange: true })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', shop: 'collection', draft })
    start(appearance, draft)
    app.dispatch({ type: 'abandon-race' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', shop: 'collection', restoreShop: appearance })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', returnTo: 'home', draft, restoreTab: 'collection' })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay.type).toBe('none')
  })

  it('opens Appearance for the selected Shop car without applying a trial or saving a draft', () => {
    const { app, start, writes } = setup()
    const open = () => app.dispatch({ type: 'open-garage-appearance', car: 'green' })
    open()
    expect(app.snapshot().overlay.type).toBe('none')
    app.dispatch({ type: 'open-shop' })
    open()
    expect(app.snapshot().overlay).toEqual({ type: 'garage', car: 'green', returnTo: 'home', restoreTab: 'paint' })
    const draft = { ...DEFAULT_PLAYER_BUILDS, blue: transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.blue, 'speed', 'braking') }
    app.dispatch({ type: 'open-shop', car: 'blue', draft, exchange: true })
    start(appearance, draft)
    app.dispatch({ type: 'abandon-race' })
    expect(app.snapshot().overlay).toMatchObject({ shop: 'collection', restoreShop: appearance })
    open()
    expect(app.snapshot().overlay).toEqual({ type: 'garage', draft, car: 'green', returnTo: 'home', restoreTab: 'paint' })
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('rolls back a partially published trial when a race listener fails at startup', () => {
    const { app, race, start, writes } = setup()
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    const unsubscribe = race.subscribe(snapshot => {
      if (snapshot.setup?.shopTrial) throw new Error('Track renderer unavailable')
    })
    expect(() => start()).toThrow('Track renderer unavailable')
    unsubscribe()
    expect(race.snapshot().track).toBeNull()
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'garage' } })
    app.dispatch({ type: 'close-overlay' })
    expect(app.snapshot().overlay.type).toBe('none')
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('restarts, exits and backgrounds without writing any race state or opening other activities', () => {
    const { app, race, start, writes } = setup()
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    start()
    const firstRun = race.snapshot().runId
    race.advance(3.5, input)
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'restart-race' })
    expect(race.snapshot().runId).not.toBe(firstRun)
    app.dispatch({ type: 'open-track-share', track: original })
    app.dispatch({ type: 'start-race' })
    app.dispatch({ type: 'open-cup' })
    expect(app.snapshot()).toMatchObject({ mode: 'race', overlay: { type: 'none' } })
    app.dispatch({ type: 'pause-race' })
    app.dispatch({ type: 'abandon-race' })
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'garage', returnTo: 'home', restoreShop: appearance } })
    start()
    handleBackground(app)
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'garage', restoreShop: appearance } })
    expect(race.snapshot().track).toBeNull()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('rejects unsupported looks, unequipped skins, stale epochs and an established lobby', () => {
    const { app, race, start, putInLobby, changeEpoch } = setup()
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    start({ ...appearance, finish: 'matte' })
    start({ ...appearance, car: 'green', skin: 'green:monster-truck' })
    app.dispatch({ type: 'test-drive-shop', appearance, accountEpoch: 3 })
    expect(race.snapshot().track).toBeNull()
    start()
    changeEpoch()
    race.advance(0.05, input)
    expect(app.snapshot()).toMatchObject({ mode: 'home', overlay: { type: 'none' } })
    expect(race.snapshot().track).toBeNull()
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    putInLobby()
    start()
    expect(race.snapshot().track).toBeNull()
  })

  it('uses a Neon color earned on another car for the temporary appearance', () => {
    const { app, race, start, writes } = setup()
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    const neon = { ...appearance, finish: 'matte', neon: 'gold' } satisfies ShopAppearance
    start(neon)
    expect(race.snapshot().setup?.shopTrial).toEqual(neon)
    app.dispatch({ type: 'go-home' })
    expect(app.snapshot().overlay).toMatchObject({ type: 'garage', restoreShop: neon })
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('lets a guest drive factory Metallic while keeping owner-only test drives closed', () => {
    const { app, race, start } = setup(true)
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    app.dispatch({ type: 'test-drive-skin', car: 'green', skin: 'green:monster-truck' })
    expect(race.snapshot().track).toBeNull()
    start()
    expect(race.snapshot().setup?.shopTrial).toEqual(appearance)
  })


  it('requires fresh published terms online and permits cached available terms offline for a signed-in guest', async () => {
    const getConfig = vi.fn().mockResolvedValue({ ...DEFAULT_SHOP_CONFIG, listings: [] })
    const shop: ShopClient = {
      getConfig, lastPublishedConfig: () => DEFAULT_SHOP_CONFIG, recover: vi.fn(), submit: vi.fn(),
    }
    let online = true
    const { app, race, start } = setup(false, shop, () => online)
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    start()
    await vi.waitFor(() => expect(app.snapshot().notice).toBe('This item is currently unavailable for a test drive.'))
    expect(race.snapshot().track).toBeNull()

    getConfig.mockRejectedValueOnce(new Error('Service unavailable'))
    const signal = new AbortController().signal
    await app.testDriveShop({ type: 'test-drive-shop', appearance, accountEpoch: 4 }, signal)
    expect(race.snapshot().track).toBeNull()

    online = false
    await app.testDriveShop({ type: 'test-drive-shop', appearance, accountEpoch: 4 }, signal)
    expect(race.snapshot().setup?.shopTrial).toEqual(appearance)
    expect(getConfig).toHaveBeenCalledTimes(2)
  })

  it('does not start a trial when its Garage closes during the live availability check', async () => {
    let release: ((config: typeof DEFAULT_SHOP_CONFIG) => void) | undefined
    const live = new Promise<typeof DEFAULT_SHOP_CONFIG>(resolve => { release = resolve })
    const shop: ShopClient = { getConfig: () => live, recover: vi.fn(), submit: vi.fn() }
    const { app, race } = setup(false, shop)
    app.dispatch({ type: 'open-garage', returnTo: 'home' })
    const pending = app.testDriveShop({ type: 'test-drive-shop', appearance, accountEpoch: 4 }, new AbortController().signal)
    app.dispatch({ type: 'close-overlay' })
    release?.(DEFAULT_SHOP_CONFIG)
    await pending
    expect(race.snapshot().track).toBeNull()
    expect(app.snapshot().overlay.type).toBe('none')
  })

  it('cannot displace an active race or its outstanding results', async () => {
    const { app, race, start } = setup()
    app.dispatch({ type: 'open-track-library', purpose: 'race' })
    app.dispatch({ type: 'select-track-for-race', id: original.id })
    app.dispatch({ type: 'start-race' })
    await Promise.resolve()
    const run = race.snapshot().runId
    start()
    expect(race.snapshot()).toMatchObject({ runId: run, track: original })
    race.advance(4, input)
    expect(app.snapshot().overlay.type).toBe('results')
    start()
    expect(race.snapshot()).toMatchObject({ runId: run, track: original })
  })
})
