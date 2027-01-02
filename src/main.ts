import { IndexedDbRankedProofStore } from './infrastructure/storage/indexedDbRankedProofStore'
import { BrowserDriftBestRepository } from './infrastructure/storage/driftBestRepository'
import { BrowserDriftPublicationProofRepository } from './infrastructure/storage/driftPublicationProofRepository'
import { driftPlayerId } from './application/race/driftAccess'
import { weatherDefinition } from '@/domain/race/weather'
import { PushTapNavigation } from '@/application/progression/pushTapNavigation'
import { consumeNativePushTap } from '@/infrastructure/auth/nativePushDevice'
import { consumeBrowserPushTap, watchBrowserPushTap } from '@/infrastructure/notifications/webPushWorkerClient'
import { readSeasonMedia } from '@/infrastructure/seasonMedia'
import { createFramingReader } from '@/infrastructure/seasonCardFraming'
import { preloadEquippedSkins } from '@/presentation/loadStudioSkin'
import { createNativeCloudProgress, TRACKFORGE_API_BASE } from '@/infrastructure/auth/nativeCloudProgress'
import { createBrowserCloudProgress } from '@/infrastructure/auth/browserCloudProgress'
import { playOnlineAction } from '@/infrastructure/browserGame'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { initializeDesktopDistribution } from '@/infrastructure/updates/desktopDistribution'
import { createInstalledUpdateProvider } from '@/infrastructure/updates/installedUpdateProvider'
import { androidRelease, initializeAndroidRelease } from '@/infrastructure/updates/androidRelease'
import { readGameVersion } from '@/infrastructure/gameVersion'
import { readGamePhysicsVersion } from '@/infrastructure/updates/gamePhysicsVersion'
import { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { consumeIncomingTrack, drainIncomingTrackImports, serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { createAndroidNearby } from '@/infrastructure/multiplayer/androidNearby'
import { createLanNearby } from '@/infrastructure/multiplayer/lanNearby'
import { selectNearbyConnection } from '@/infrastructure/multiplayer/selectNearbyConnection'
import { validateTrack } from '@/domain/track/trackValidation'
import { BrowserCupRepository } from '@/infrastructure/storage/cupRepository'
import { handleBackground } from '@/application/backgroundLifecycle'
import { rewardBackControl } from '@/ui/dialogController'
import { handleAndroidBack } from '@/application/androidBackNavigation'
import { audioVolumes, musicGain, type AudioVolumeSetting } from '@/application/audioVolume'
import { createApplication } from '@/app/createApplication'
import { AppController } from '@/application/appController'
import { SYSTEM_STARTER_TRACK_ID } from '@/domain/track/trackCreator'
import { isUntouchedLegacyStarter } from '@/migrations/legacyStarterIdentity'
// TEMPORARY one-time release migration: delete this import and startup call together.
import { migrateInboxChallengeTracksV1, reconcileRestoredInboxTracks } from '@/migrations/migration_inbox_challenge_tracks_v1'
import { localInboxConsolidation } from '@/migrations/inboxChallengeLocalConsolidation'
import { migrateTrackCreatorCredits } from '@/migrations/migration_track_creator_v1'
import { browserHomeDialogue } from '@/infrastructure/homeDialogue'
import { BrowserStorage } from '@/infrastructure/storage/browserStorage'
import { configurePromotionHistory } from '@/infrastructure/storage/promotionHistory'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { BrowserPreferencesRepository } from '@/infrastructure/storage/preferencesRepository'
import { BrowserLastRaceRepository } from '@/infrastructure/storage/lastRaceRepository'
import { BrowserScoreRepository } from '@/infrastructure/storage/scoreRepository'
import { PersonalSync } from '@/application/progression/personalSync'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import { DrivingTimeRecorder } from '@/application/progression/drivingTimeRecorder'
import { IndexedDbReceivedChallengeGhostRepository } from '@/infrastructure/storage/indexedDbReceivedChallengeGhostRepository'
import { getTrackSigningKeys } from '@/infrastructure/storage/trackSigningKeyStore'
import { BrowserGhostRepository } from '@/infrastructure/storage/ghostRepository'
import { IndexedDbTrackRepository } from '@/infrastructure/storage/indexedDbTrackRepository'
import { TRACK_LIBRARY_RECOVERY_SESSION_KEY } from '@/infrastructure/storage/trackLibraryRecovery'
import { PhaserSceneHost } from '@/phaser/sceneHost'
import { playVictoryFireworks } from '@/phaser/rendering/victoryFireworks'
import { DomUiHost } from '@/ui/uiHost'
import { RaceFrameDiagnostics } from '@/infrastructure/qa/raceFrameDiagnostics'
import { installRacePerformance } from '@/infrastructure/qa/racePerformance'
import '@/styles/app.css'
import { getCarPaint } from '@/domain/progression/carPaint'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import { RaceSession } from '@/application/race/raceSession'
import { selectSoundtrack } from '@/application/soundtrack'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { mathRandom } from '@/infrastructure/random/mathRandom'
import { startupArtworkReady } from './startupArtworkGate'
import { readBindings, saveBindings, type DriverBindings } from '@/application/controls/driverBindings'
import { connectGamepad } from '@/ui/gamepad'
import { inputForPedals, RaceInputController } from '@/phaser/input/raceInput'
import { FeedbackRouter } from '@/application/feedback/feedbackRouter'
import {
  BrowserToneSink,
  WebAudioAdapter,
} from '@/infrastructure/feedback/webAudioAdapter'
import { HapticsAdapter } from '@/infrastructure/feedback/hapticsAdapter'
import { BrowserMusicPlayer } from '@/infrastructure/feedback/musicPlayer'
import { PhaserMusicBackend } from '@/infrastructure/feedback/phaserMusicBackend'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { REMIX_TRACK } from '@/domain/progression/seasonMedia'
import { createSeasonSoundtrack, type MusicTrack } from '@/infrastructure/feedback/seasonSoundtrack'
import remixMusic from '@/assets/music/turbo-arpeggio-remix.mp3?url&no-inline'
import cityMusic from '@/assets/music/cityscape-race.mp3?url&no-inline'
import desertMusic from '@/assets/music/desert-race.mp3?url&no-inline'
import editorMusic from '@/assets/music/felt-and-string.mp3?url&no-inline'
import menuMusic from '@/assets/music/main-menu.mp3?url&no-inline'
import grassMusic from '@/assets/music/grass-race.mp3?url&no-inline'
import kidsRoomMusic from '@/assets/music/kids-room-race.mp3?url&no-inline'

const appRoot = document.querySelector<HTMLElement>('#app')
if (!appRoot) throw new Error('TrackForge requires an #app mount point')

const gameContainer = document.createElement('div')
gameContainer.id = 'game-container'
const uiRoot = document.createElement('div')
uiRoot.id = 'ui-root'
appRoot.replaceChildren(gameContainer, uiRoot)

await initializeDesktopDistribution()

const storage = new BrowserStorage()
configurePromotionHistory(storage)
const trackStore = await IndexedDbTrackRepository.open(window.localStorage, indexedDB,
  sessionStorage.getItem(TRACK_LIBRARY_RECOVERY_SESSION_KEY) === '1')
sessionStorage.removeItem(TRACK_LIBRARY_RECOVERY_SESSION_KEY)
if (!trackStore.isInRecoveryMode()) {
  // Retire untouched system copies only. Never erase changed art or track data.
  for (const track of trackStore.list()) {
    if (!isUntouchedLegacyStarter(track) ||
        !(track.origin === 'seeded' || track.id === SYSTEM_STARTER_TRACK_ID ||
          (!track.origin && !track.creator && track.id.startsWith('starter-')))) continue
    if (!await trackStore.remove(track.id)) console.error('Could not remove the retired starter circuit.')
  }
}

const scoreStore = new BrowserScoreRepository(storage)
const lastRaceStore = new BrowserLastRaceRepository(storage)
const geometry = new TrackGeometryService()
const nearbyConnection = selectNearbyConnection(createAndroidNearby(), createLanNearby())
const nearbyTransport = nearbyConnection.transport
const nearby = nearbyTransport && new NearbyRace(nearbyTransport,
  (track) => {
    const { path } = geometry.get(track)
    return validateTrack(track, path.totalLength, path).ready
  }, undefined, serializeSharedTrack)
const initialPreferences = new BrowserPreferencesRepository(storage)
// TEMPORARY one-time migration: safe to remove with its isolated module.
if (!trackStore.isInRecoveryMode() && !(await migrateTrackCreatorCredits(storage, trackStore, initialPreferences)).ok) {
  console.error('Track creator migration could not be persisted. It will be retried on the next launch.')
}
const seasonSoundtrack = createSeasonSoundtrack((track, gain) => music.setTrack(track, gain))
const music = new BrowserMusicPlayer<NonNullable<MusicTrack>>({
  [REMIX_TRACK]: remixMusic,
  menu: menuMusic,
  editor: editorMusic,
  grass: grassMusic,
  cityscape: cityMusic,
  desert: desertMusic,
  'kids-room': kidsRoomMusic,
}, new PhaserMusicBackend(() => sceneHost.webAudio), seasonSoundtrack.unavailable)
const toneSink = new BrowserToneSink(() => sceneHost.webAudio, music)
const feedback = new FeedbackRouter({
  audio: new WebAudioAdapter(() => toneSink, true),
  haptics: new HapticsAdapter(
    navigator.vibrate?.bind(navigator),
    true,
  ),
})
const ghostStore = new BrowserGhostRepository(storage)
const receivedGhosts = await IndexedDbReceivedChallengeGhostRepository.open()
const localSigner = async () => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw', (await getTrackSigningKeys()).publicKey))))
const cupStore = new BrowserCupRepository(storage)
const inboxMigration = localInboxConsolidation({
  tracks: trackStore, ghosts: ghostStore, scores: scoreStore, received: receivedGhosts,
  preferences: initialPreferences, lastRace: lastRaceStore, cups: cupStore, storage,
})
if (!trackStore.isInRecoveryMode()) {
  try {
    await migrateInboxChallengeTracksV1(storage, inboxMigration, trackStore.list().some(track => track.inboxChallengeOrigin) ? await localSigner() : undefined)
  } catch (error) {
    console.error('Inbox challenge migration failed; source tracks retained for retry.', error)
  }
}
let qaAdvancing = false
const drivingTime = new DrivingTimeRecorder({
  owner: () => {
    const account = cloudProgress?.snapshot()
    const epoch = cloudProgress?.accountEpoch?.()
    return navigator.onLine && account?.progress && !account.authOnly && !account.rehearsal && epoch !== undefined
      ? { userId: account.userId, epoch } : undefined
  },
  send: async (owner, minutes) => {
    if (!cloudProgress?.recordDrivingTime) throw new Error('Driving time unavailable.')
    await cloudProgress.recordDrivingTime(owner, minutes)
  },
  failed: () => console.warn('Driving time sync unavailable.'),
})
const raceSession = new RaceSession({
  drivingTicks: ticks => {
    if (!qaAdvancing && !document.hidden && !nativePaused) drivingTime.recordTicks(ticks)
  },
  flushDrivingTime: () => drivingTime.flush(),
  rehearsalKey: () => cloudProgress?.rehearsalKey?.(),
  nearby,
  scoreStore,
  ghostStore,
  captureAppearance: car => {
    const { quests, preferences } = controller.snapshot()
    const skin = equippedVehicleSkin(quests, car)
    return { paint: getCarPaint(quests?.ledger.paintGarage, car).equipped,
      ...(skin ? { skin } : {}),
      ...(preferences.neonColor ? { neonColor: preferences.neonColor } : {}) }
  },
  random: mathRandom,
  feedback,
  geometry,
})
let driverBindings = readBindings(storage)
const bindings = {
  read: () => driverBindings,
  save: (next: DriverBindings) => {
    if (!saveBindings(storage, next)) return false
    driverBindings = next
    return true
  },
}
const raceControls = new RaceInputController(bindings.read)
await initializeAndroidRelease()
const cloudProgress = createNativeCloudProgress(storage) ?? createBrowserCloudProgress(storage)
trackStore.setDriftOwner(() => driftPlayerId(cloudProgress?.snapshot()))
const updateProvider = createInstalledUpdateProvider(TRACKFORGE_API_BASE)
const playOnline = playOnlineAction(window.location.origin, window.open.bind(window))
let canApplyPersonalSync = () => false
const personalSync = cloudProgress ? new PersonalSync(cloudProgress, storage, trackStore, { scores: scoreStore, ghosts: ghostStore, canApply: () => canApplyPersonalSync(), reconcileInboxTracks: async (owner, pinned) => {
  if (!trackStore.isInRecoveryMode() && trackStore.list().some(track => track.inboxChallengeOrigin || track.inboxCourse)) {
    await reconcileRestoredInboxTracks(inboxMigration, await localSigner(), owner, pinned)
  }
}, receivedGhosts, consolidateRetiredTracks: async (merges, owner) => {
  if (trackStore.isInRecoveryMode()) throw new Error('Track recovery mode prevents migration.')
  await inboxMigration.consolidate(merges, owner)
} }) : undefined
const controller = new AppController({
  driftProofs: new BrowserDriftPublicationProofRepository(storage),
  driftBests: new BrowserDriftBestRepository(storage),
  arcadeStore: async () => new (await import('./infrastructure/storage/indexedDbPlaygroundStore')).IndexedDbPlaygroundStore(),
  feedback,
  nearby,
  cupStore,
  weeklyCupMenuStorage: storage,
  isOnline: () => navigator.onLine,
  ...(cloudProgress ? { cloudProgress, cloudActivityQueue: new CloudActivityQueue(storage), careerDiagnosticStorage: storage,
    rankedProofStore: new IndexedDbRankedProofStore(indexedDB) } : {}),
  ...(personalSync ? { personalSync } : {}),
  trackStore,
  receivedGhosts,
  localSigner,
  scoreStore,
  lastRaceStore,
  preferencesStore: initialPreferences,
  raceSession,
  geometry,
})
canApplyPersonalSync = () => {
  const state = controller.snapshot()
  return !document.hidden && !nativePaused && navigator.onLine && state.mode === 'home' && (state.overlay.type === 'none' || state.overlay.type === 'options')
}
const frameDiagnostics = new RaceFrameDiagnostics()
const supportsLongTasks = typeof PerformanceObserver !== 'undefined' &&
  PerformanceObserver.supportedEntryTypes?.includes('longtask')
const longTaskObserver = supportsLongTasks ? new PerformanceObserver(list => {
  for (const entry of list.getEntries()) frameDiagnostics.recordLongTask(entry.startTime, entry.duration)
}) : undefined
longTaskObserver?.observe({ entryTypes: ['longtask'] })
const captureRacePerformance = (sampleLimit?: number) => ({
  timings: frameDiagnostics.report(raceSession.snapshot().runId, sampleLimit),
  device: {
    userAgent: navigator.userAgent,
    pixelRatio: window.devicePixelRatio,
    buildRun: import.meta.env.VITE_TRACKFORGE_BUILD_RUN ?? null,
    buildAttempt: import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT ?? null,
    nativeRelease: androidRelease() ?? null,
    gameVersion: readGameVersion() ?? null,
    physicsVersion: readGamePhysicsVersion() ?? null,
    longTaskSupported: Boolean(supportsLongTasks),
    viewport: [window.innerWidth, window.innerHeight],
  },
})
nearby?.setPerformanceCapture(() => captureRacePerformance(2400))
const nativeExit = registerPlugin<{ exit(): Promise<void> }>('TrackForgeApp')
const homeDialogue = browserHomeDialogue(cloudProgress, storage, () => controller.snapshot(), () => controller.cloudSyncInfo())
const uiHost = new DomUiHost(uiRoot, controller, {
  bindings,
  homeDialogue,
  ...(playOnline ? { playOnline } : {}),
  readCardFraming: createFramingReader(),
  readPoster: async (id: string) => {
    const media = await readSeasonMedia()
    return id === media.id ? media.poster : null
  },
  ...(cloudProgress ? { cloudProgress, syncDevice: (recoverMissing?: boolean) => controller.syncPersonalData(recoverMissing), disableDeviceSync: () => personalSync?.disable(), enableDeviceSync: (owner: string) => {
    if (cloudProgress.snapshot()?.userId !== owner) throw new Error('Account changed.')
    if (!cloudProgress.snapshot()?.trackBackupsAllowed || !personalSync) return
    personalSync.enable(owner)
    controller.requestStartupFollowup()
  }, careerAccountReady: () => controller.retryCareerFinish(), cloudSyncInfo: () => controller.cloudSyncInfo(), subscribeCloudSync: (listener: () => void) => controller.subscribeCloudSync(listener) } : {}),
  playVictoryFireworks,
  ...(Capacitor.getPlatform() === 'android' ? { exitApp: () => nativeExit.exit() } : {}),
  nearby,
  ...(nearbyConnection.modes ? { nearbyConnections: nearbyConnection.modes } : {}),
  raceSession,
  raceControls,
  feedback,
  frameDiagnostics: captureRacePerformance,
  raceCameraRotation: () => sceneHost.raceCameraRotation(),
  geometry,
  editorViewport: {
    camera: () => sceneHost.editorCameraSnapshot(),
    aim: active => sceneHost.setDrivePreview(active),
  },
  prepareRace: (track, trackGeometry, lighting, surface) => sceneHost.prepareRace(track, trackGeometry, lighting, surface),
  previewAudioVolume: setAudioVolume,
  ...(updateProvider ? { updateProvider } : {}),
})
const racePerformance = (import.meta.env.DEV || import.meta.env.VITE_TRACKFORGE_RACE_PERF === '1') &&
  new URLSearchParams(location.search).has('racePerf')
  ? installRacePerformance()
  : undefined
const sceneHost = new PhaserSceneHost(
  gameContainer,
  controller,
  raceSession,
  { raceControls,
  onConeHit: strength => feedback.handle({ type: 'cone-hit', strength }),
  geometry,
  racePerformance,
  frameDiagnostics },
)
const application = createApplication({ sceneHost, uiHost })

function setAudioVolume(setting: AudioVolumeSetting, volume: number): void {
  if (setting === 'musicVolume') music.setVolume(musicGain(volume))
  else toneSink.setVolume(volume / 100)
}

function syncAudio(snapshot: ReturnType<typeof controller.snapshot>): void {
  const { musicVolume, soundEffectsVolume } = audioVolumes(snapshot.preferences)
  feedback.setChannels({ audio: soundEffectsVolume > 0, haptics: snapshot.preferences.hapticsEnabled })
  toneSink.setVolume(soundEffectsVolume / 100)
  const soundtrack = selectSoundtrack(snapshot, raceSession.snapshot().track)
  seasonSoundtrack.select(soundtrack, musicVolume > 0)
  music.setVolume(musicGain(musicVolume))
}

sceneHost.setRacePreparationForeground(!document.hidden)
toneSink.setForeground(!document.hidden)
seasonSoundtrack.setForeground(!document.hidden)
music.setForeground(!document.hidden)
syncAudio(controller.snapshot())
await startupArtworkReady
// Browser sessions end on reload. Always give returning players an email sign-in entry point.
const showAccountWelcome = Boolean(cloudProgress && (cloudProgress.emailOnly || storage.get(STORAGE_KEYS.accountWelcome) !== '1'))
if (showAccountWelcome) controller.dispatch({ type: 'open-account-welcome' })
application.start()

// Android sends system Back through this cancelable event. When game navigation
// handles it, preventDefault suppresses the native exit confirmation.
function navigateBack(allowExit = false): boolean {
  const back = rewardBackControl(uiRoot)
  if (back) {
    back.click()
    return true
  }
  const state = controller.snapshot()
  if (state.mode === 'home' && state.overlay.type === 'none') {
    const close = uiRoot.querySelector<HTMLButtonElement>('.home-conversation:not([data-step="greet"]) .driver-close, .home-destinations:not([hidden]) [data-action="home-back"]')
    if (close) {
      close.click()
      return true
    }
    if (!allowExit) return false
  }
  return handleAndroidBack(state, (command) => controller.dispatch(command))
}
const onAndroidBack = (event: Event): void => {
  if (navigateBack(true)) event.preventDefault()
}
const stopGamepad = connectGamepad({
  root: uiRoot,
  driving: () => {
    const state = controller.snapshot()
    return state.mode === 'race' && !state.paused && state.overlay.type === 'none'
  },
  drive: (pad, pressed) => raceControls.setGamepad(pad, pressed),
  back: navigateBack,
})
if (Capacitor.isNativePlatform()) {
  window.addEventListener('trackforge:android-back', onAndroidBack)
}
// The optional account welcome precedes the existing local display-name flow.
const ensurePlayerName = () => {
  if (!controller.snapshot().preferences.displayName) controller.dispatch({ type: 'open-player-name' })
}
if (showAccountWelcome) {
  const unsubscribeWelcome = controller.subscribe(snapshot => {
    if (snapshot.overlay.type === 'account-welcome') return
    unsubscribeWelcome()
    if (!storage.set(STORAGE_KEYS.accountWelcome, '1')) console.error('Could not save account welcome preference.')
    ensurePlayerName()
  })
} else {
  ensurePlayerName()
}

if (Capacitor.getPlatform() === 'android') {
  let incomingTrackImports: Promise<void> = Promise.resolve()
  let waitingForPlayerName = false
  let unsubscribePlayerName: (() => void) | undefined

  const processIncomingTrack = async (): Promise<void> => {
    if (!controller.snapshot().preferences.displayName || controller.snapshot().overlay.type === 'account-welcome') {
      if (!waitingForPlayerName) {
        waitingForPlayerName = true
        unsubscribePlayerName = controller.subscribe(snapshot => {
          if (!snapshot.preferences.displayName || snapshot.overlay.type === 'account-welcome') return
          unsubscribePlayerName?.()
          unsubscribePlayerName = undefined
          waitingForPlayerName = false
          enqueueIncomingTrackImport()
        })
      }
      return
    }

    try {
      await drainIncomingTrackImports(
        consumeIncomingTrack,
        content => controller.importIncomingTrack(content),
        reason => controller.reportIncomingTrackError(reason),
      )
    } catch (error) {
      console.error('Could not read the opened Track Forge file.', error)
      await controller.reportIncomingTrackError('read_failed')
    }
  }

  function enqueueIncomingTrackImport(): void {
    incomingTrackImports = incomingTrackImports.then(processIncomingTrack, processIncomingTrack)
  }

  window.addEventListener('trackforge:incoming-track', enqueueIncomingTrackImport)
  enqueueIncomingTrackImport()
}

export const gameReady = sceneHost.whenReady()

export function hasStartupCloudSync(): boolean {
  return Boolean(cloudProgress?.canRestore?.() && controller.snapshot().overlay.type === 'none' && navigator.onLine)
}

export function syncStartupCloud(signal: AbortSignal, report: (fraction: number, phase: string) => void): Promise<void> {
  return controller.syncStartupCloud(signal, report).then(() => { controller.preloadWeeklyCup() })
}
export function prepareStartupHomeRacer(): Promise<void> {
  return uiHost.homeRacer.prepareStartup()
}
export const startupGraphicsQuality = controller.snapshot().preferences.graphicsQuality ?? 'medium'

function lastStartupCircuit() {
  const lastRace = lastRaceStore.load()
  if (!lastRace) return undefined
  const track = trackStore.find(lastRace.trackId) ??
    OFFICIAL_COURSES.find(course => course.track.id === lastRace.trackId)?.track
  if (!track) return undefined
  const { lighting, weather } = lastRace.setup
  return { track, lighting: lighting ?? track.lighting, surface: weatherDefinition(weather).surfaceWeathering }
}

/** Warm the most likely next circuit, not an unbounded library of atlases. */
export async function prepareStartupRace(
  report: (progress: number) => void,
  showLastCircuit?: (name: string, path: RoadPath) => void,
): Promise<void> {
  await gameReady
  const last = lastStartupCircuit()
  if (last && showLastCircuit) showLastCircuit(last.track.name, geometry.get(last.track).path)
  const track = last?.track ?? OFFICIAL_COURSES[0]?.track
  if (!track) { report(1); return }
  await sceneHost.prepareStartupRace(track, last?.lighting ?? track.lighting, report, last?.surface)
}

// Render the controls before a scene uses their bounds to fit the camera.
let cupPrefetchOwner: string | undefined
let cupPrefetchEpoch: number | undefined
function preloadCupAfterAccountChange(): void {
  const owner = cloudProgress?.snapshot()?.userId
  const epoch = cloudProgress?.accountEpoch?.()
  if (owner === cupPrefetchOwner && epoch === cupPrefetchEpoch) return
  cupPrefetchOwner = owner
  cupPrefetchEpoch = epoch
  if (owner) queueMicrotask(() => controller.preloadWeeklyCup())
}
let gameEntered = false
let nativePaused = false
let promptingNotifications = false
const pushTapNavigation = new PushTapNavigation({
  cloud: cloudProgress,
  ready: () => {
    const state = controller.snapshot()
    return gameEntered && !nativePaused && !document.hidden && navigator.onLine && controller.canNavigateNotification() &&
      state.mode === 'home' && (state.overlay.type === 'none' || state.overlay.type === 'promotion') &&
      !uiRoot.querySelector('[data-required-update]')
  },
  dispatch: command => {
    if (controller.snapshot().overlay.type === 'promotion') controller.dispatch({ type: 'close-overlay' })
    controller.dispatch(command)
    if (controller.snapshot().overlay.type === 'none' && command.type !== 'open-inbox') controller.dispatch({ type: 'open-inbox' })
  },
  refreshInbox: () => window.dispatchEvent(new Event('trackforge:notification-refresh')),
})

let pushTapRead: Promise<void> | undefined
let pushTapReadAgain = false
function readPushTap(): Promise<void> {
  if (document.hidden || nativePaused) return Promise.resolve()
  if (pushTapRead !== undefined) { pushTapReadAgain = true; return pushTapRead }
  pushTapRead = (async () => {
    do {
      pushTapReadAgain = false
      try {
        const tap = await (Capacitor.getPlatform() === 'android' ? consumeNativePushTap() : consumeBrowserPushTap())
        if (pushTapNavigation.receive(tap)) window.dispatchEvent(new Event('trackforge:notification-open'))
      } catch { console.warn('Could not retrieve notification destination.') }
    } while (pushTapReadAgain)
  })().finally(() => { pushTapRead = undefined })
  return pushTapRead
}

const stopBrowserPushTap = watchBrowserPushTap(() => { void readPushTap() })
const wakeNativePushTap = () => { void readPushTap() }
window.addEventListener('trackforge:notification-tap', wakeNativePushTap)

export async function hasStartupNotificationTap(): Promise<boolean> {
  await readPushTap()
  return pushTapNavigation.hasPending
}

function promptForHomeNotifications(): void {
  const snapshot = controller.snapshot()
  if (!gameEntered || nativePaused || document.hidden || !navigator.onLine || snapshot.mode !== 'home' || snapshot.overlay.type !== 'none') return
  const account = cloudProgress?.snapshot()
  if (!account?.progress || account.authOnly || account.rehearsal || promptingNotifications) return
  const preferences = cloudProgress?.pushNotifications
  if (!preferences?.promptOnHome || Capacitor.getPlatform() !== 'android') return
  promptingNotifications = true
  void preferences.promptOnHome().catch(() => { console.warn('Could not initialize Android notifications.') }).finally(() => { promptingNotifications = false })
}
const stopSceneSync = controller.subscribe((snapshot) => {
  preloadEquippedSkins(snapshot.quests?.studioSkins)
  sceneHost.start(snapshot.mode)
  syncAudio(snapshot)
  if (snapshot.mode === 'home') preloadCupAfterAccountChange()
  promptForHomeNotifications()
  if (pushTapNavigation.hasPending) queueMicrotask(() => pushTapNavigation.flush())
})

// The QA bridge exists only on the Vite dev server with ?qa.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('qa')) {
  const qaWindow = window as Window & {
    __trackForgeQa?: {
      snapshot: () => unknown
      advanceRace: (seconds: number) => void
      pauseRace: () => void
      resumeRace: () => void
    }
  }
  qaWindow.__trackForgeQa = {
    pauseRace: () => raceSession.setPaused(true),
    resumeRace: () => raceSession.setPaused(false),
    advanceRace: (seconds) => {
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 20) throw new Error('Invalid QA race interval')
      const { setup } = raceSession.snapshot()
      if (!setup || setup.mode === 'nearby') throw new Error('Start a local race before advancing QA time')
      const input = inputForPedals({ steering: 0, throttle: 0, braking: false }, controller.snapshot().preferences.pedalMode)
      // RaceSession keeps its normal fixed physics tick and caps frame catch-up at 250 ms.
      qaAdvancing = true
      try {
        for (let remaining = seconds; remaining > 0 && !raceSession.snapshot().result; remaining -= 0.25) {
          raceSession.advance(Math.min(0.25, remaining), input)
        }
      } finally { qaAdvancing = false }
    },
    snapshot: () => {
      const app = controller.snapshot()
      const race = raceSession.snapshot().state
      const player = race?.vehicles.find((vehicle) => vehicle.player)
      return {
        mode: app.mode,
        editor: {
          points: app.editor.points.length,
          trees: app.editor.trees.length,
          history: app.editor.history.length,
          gestureActive: app.editor.gestureStart !== null,
          // QA-only draft content: inspect edits without implicitly saving them.
          controlPoints: app.editor.points,
          scenery: app.editor.scenery,
          recoveryCheckpoints: app.editor.recoveryCheckpoints,
          environmentId: app.editor.environmentId,
        },
        camera: sceneHost.editorCameraSnapshot(),
        controls: { ...raceControls.snapshot() },
        race: race
          ? {
              setup: raceSession.snapshot().setup,
              phase: race.phase,
              lighting: raceSession.snapshot().setup?.lighting,
              elapsed: race.elapsed,
              paused: race.paused,
              vehicleCount: race.vehicles.length,
              ghostVisible: app.preferences.showGhost !== false && Boolean(raceSession.snapshot().ghost),
              vehicles: race.vehicles.map((vehicle) => ({
                car: vehicle.car, player: vehicle.player, x: vehicle.x, y: vehicle.y,
                z: vehicle.z, structureRunId: vehicle.structureRunId,
              })),
              player: player
                ? {
                    speed: player.speed,
                    slip: player.slip,
                    x: player.x,
                    y: player.y,
                    lap: player.lap,
                    grounded: player.grounded,
                    z: player.z,
                    pathIndex: player.pathIndex,
                    structureRunId: player.structureRunId,
                    angle: player.angle,
                    surface: player.currentSurface,
                  }
                : null,
            }
          : null,
      }
    },
  }
}

const unlockAudio = (): void => {
  feedback.unlock()
  toneSink.resume()
  music.unlock()
}

function requestStartupFollowupWhenOnline(initialEntry = false): void {
  if (!gameEntered || document.hidden || nativePaused || !navigator.onLine || (!cloudProgress?.snapshot() && !cloudProgress?.canRestore?.())) return
  controller.preloadWeeklyCup()
  if (initialEntry) controller.requestStartupFollowup()
  else controller.requestLifecycleFollowup()
}

export function enterGame(): void {
  uiHost.homeRacer.enterGame()
  gameEntered = true
  unlockAudio()
  feedback.handle({ type: 'ui', emphasis: 'confirm' })
  document.addEventListener('pointerup', unlockAudio)
  document.addEventListener('keydown', unlockAudio)
  requestStartupFollowupWhenOnline(true)
  pushTapNavigation.flush()
  void readPushTap()
  promptForHomeNotifications()
}

function background(): void {
  if (raceSession.snapshot().setup?.mode === 'nearby' && !raceSession.snapshot().result) {
    controller.dispatch({ type: 'go-home' })
  } else handleBackground(controller)
}

function syncForeground(): void {
  const active = !document.hidden && !nativePaused
  sceneHost.setRacePreparationForeground(active)
  controller.setCloudForeground(active)
  if (active) void initializeAndroidRelease()
  if (active) toneSink.resume()
  toneSink.setForeground(active)
  seasonSoundtrack.setForeground(active)
  music.setForeground(active)
  if (active && controller.snapshot().mode === 'home') void homeDialogue.flush()
  if (active) requestStartupFollowupWhenOnline()
  pushTapNavigation.flush()
  if (active) void readPushTap()
  if (active) promptForHomeNotifications()
  if (active && navigator.onLine) void cloudProgress?.pushNotifications?.refresh().catch(() => { console.warn('Could not refresh push device registration.') })
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) background()
  syncForeground()
})

window.addEventListener('pagehide', () => {
  sceneHost.setRacePreparationForeground(false)
  controller.setCloudForeground(false)
  toneSink.setForeground(false)
  seasonSoundtrack.setForeground(false)
  music.setForeground(false)
})
window.addEventListener('pageshow', syncForeground)
const onConnectivityChanged = () => {
  if (navigator.onLine) void initializeAndroidRelease()
  controller.connectivityChanged(gameEntered)
  pushTapNavigation.flush()
  if (gameEntered && controller.snapshot().mode === 'home') void homeDialogue.flush()
  promptForHomeNotifications()
  if (gameEntered && navigator.onLine && !document.hidden && !nativePaused) controller.preloadWeeklyCup()
}
window.addEventListener('online', onConnectivityChanged)
window.addEventListener('offline', onConnectivityChanged)
window.addEventListener('trackforge:pause', () => {
  nativePaused = true
  syncForeground()
  background()
})
window.addEventListener('trackforge:resume', () => {
  nativePaused = false
  syncForeground()
})

window.addEventListener(
  'beforeunload',
  () => {
    window.removeEventListener('trackforge:android-back', onAndroidBack)
    window.removeEventListener('online', onConnectivityChanged)
    window.removeEventListener('offline', onConnectivityChanged)
    stopGamepad()
    stopSceneSync()
    stopBrowserPushTap()
    window.removeEventListener('trackforge:notification-tap', wakeNativePushTap)
    pushTapNavigation.destroy()
    controller.destroy()
    seasonSoundtrack.setForeground(false)
    music.destroy()
    feedback.destroy()
    application.destroy()
    longTaskObserver?.disconnect()
  },
  { once: true },
)
