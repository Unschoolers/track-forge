import { SoloDriftProgress } from './progression/soloDriftProgress'
import { driftPlayerId } from '@/application/race/driftAccess'
import { playgroundAuthor } from '@/application/playground/access'
import type { RankedGameCoordinator } from '@/application/race/rankedGameCoordinator'
import { GarageFlow } from '@/application/race/garageFlow'
import { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { PlayerIdentityCoordinator } from '@/application/progression/playerIdentityCoordinator'
import { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import { OfficialCupFlow } from '@/application/race/officialCupFlow'
import { CupPracticeFlow } from '@/application/race/cupPracticeFlow'
import { CupTrainingFlow } from '@/application/race/cupTrainingFlow'
import { WeeklyCupReader } from '@/application/race/weeklyCupReader'
import { CupFlow } from '@/application/race/cupFlow'
import { RaceGameCoordinator } from '@/application/race/raceGameCoordinator'
import { readShopTrialConfig } from '@/application/race/shopTrialConfig'
import { AppNavigation } from '@/application/appNavigation'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { DEFAULT_CUP_TRACK_IDS } from '@/application/race/circuitCup'
import { createEditorState } from '@/domain/editor/editorState'
import { DEFAULT_TERRAIN_BRUSH_RADIUS } from '@/domain/config'
import { TrackLibraryService } from '@/application/library/trackLibraryService'
import { TrackLibraryFlow } from '@/application/library/trackLibraryFlow'
import { TrackLibraryTransactions } from '@/application/library/trackLibraryTransactions'
import { asTrackId, type Track } from '@/domain/model'
import { EditorGameCoordinator } from '@/application/editor/editorGameCoordinator'
import type { AppControllerDependencies } from './appControllerDependencies'
import type { AppCommand, AppSnapshot } from './appState'
import { raceAgainTrackFields } from './appState'
import type { Unsubscribe } from './eventBus'

export interface ControllerWiring {
  readonly stateAccess: { snapshot: () => AppSnapshot; update: (state: AppSnapshot) => void }
  readonly now: () => number
  readonly isDestroyed: () => boolean
  readonly subscribe: (listener: (state: AppSnapshot) => void) => Unsubscribe
  readonly dispatch: (command: AppCommand) => void
  readonly creator: () => { readonly id: string; readonly name: string } | undefined
  readonly publishPreview: (state: AppSnapshot) => void
  readonly cupFlow: () => CupFlow
  readonly nearbyFlow: () => NearbyGameCoordinator
  readonly selectDrift: (track: Track) => void
}

/** Library persistence, editing and cloud coordination share one library and transaction owner. */
export function createLibraryCoordinators(dependencies: AppControllerDependencies, wiring: ControllerWiring, ranked: RankedGameCoordinator) {
  const { now, stateAccess } = wiring
  const library = new TrackLibraryService({
    driftProofs: dependencies.driftProofs,
    driftOwner: () => driftPlayerId(dependencies.cloudProgress?.snapshot()),
    trackStore: dependencies.trackStore,
    scoreStore: dependencies.scoreStore,
    createId:
      dependencies.createTrackId ??
      (() =>
        asTrackId(
          `track-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        )),
    now,
  })
  const transactions = new TrackLibraryTransactions({
    library,
    ...(dependencies.receivedGhosts ? { receivedGhosts: dependencies.receivedGhosts } : {}),
    ...(dependencies.localSigner ? { localSigner: dependencies.localSigner } : {}),
    trackStore: dependencies.trackStore,
    preferencesStore: dependencies.preferencesStore,
    geometry: dependencies.geometry,
    cloudProgress: dependencies.cloudProgress,
    ...stateAccess,
    subscribe: wiring.subscribe,
    isDestroyed: wiring.isDestroyed,
    librarySnapshot: () => trackFlow.librarySnapshot(),
    setRankedCandidate: candidate => ranked.setCandidate(candidate),
    selectTrackForRace: id => trackFlow.selectTrackForRace(id),
    selectSoloRaceTrack: (track, preferences) => trackFlow.selectSoloRaceTrack(track, preferences),
    applyTrackMutation: result => trackFlow.applyTrackMutation(result, true),
  })
  const cloud = new CloudGameCoordinator({
    cloudProgress: dependencies.cloudProgress,
    cloudActivityQueue: dependencies.cloudActivityQueue,
    cloudRewardQueue: dependencies.cloudRewardQueue,
    personalSync: dependencies.personalSync,
    isOnline: dependencies.isOnline,
    now,
    ...stateAccess,
    isDestroyed: wiring.isDestroyed,
    librarySnapshot: () => trackFlow.librarySnapshot(),
  })
  const editor = new EditorGameCoordinator({
    trackStore: dependencies.trackStore,
    geometry: dependencies.geometry,
    library,
    arcadeStore: dependencies.arcadeStore,
    cloud: dependencies.cloudProgress,
    hasCloud: Boolean(dependencies.cloudProgress),
    now,
    ...stateAccess,
    publishPreview: wiring.publishPreview,
    dispatch: wiring.dispatch,
    librarySnapshot: () => trackFlow.librarySnapshot(),
    creator: wiring.creator,
    applyTrackMutation: result => trackFlow.applyTrackMutation(result, true),
    persist: (result, complete) => transactions.completePersistence(result, complete),
    recordQuestActivity: event => cloud.recordQuestActivity(event),
  })
  const trackFlow: TrackLibraryFlow = new TrackLibraryFlow({
    selectDrift: wiring.selectDrift,
    library,
    transactions,
    editor,
    cupFlow: wiring.cupFlow,
    nearbyFlow: wiring.nearbyFlow,
    nearby: dependencies.nearby,
    preferencesStore: dependencies.preferencesStore,
    trackStore: dependencies.trackStore,
    scoreStore: dependencies.scoreStore,
    geometry: dependencies.geometry,
    ...stateAccess,
    now,
    creator: wiring.creator,
  })
  return { library, transactions, cloud, editor, trackFlow }
}

type LibraryCoordinators = ReturnType<typeof createLibraryCoordinators>

export function createPlayerCoordinators(dependencies: AppControllerDependencies, wiring: ControllerWiring, group: LibraryCoordinators, ranked: RankedGameCoordinator) {
  const { now, stateAccess } = wiring
  const { library, transactions, cloud, editor, trackFlow } = group
  const identity = new PlayerIdentityCoordinator({
    cloudProgress: dependencies.cloudProgress,
    preferencesStore: dependencies.preferencesStore,
    nearby: dependencies.nearby,
    library,
    createCreatorId: dependencies.createCreatorId,
    isOnline: dependencies.isOnline,
    ...stateAccess,
    isDestroyed: wiring.isDestroyed,
    cloudBusy: () => cloud.busy,
    runCloudMutation: (operation, settled) => cloud.runCloudMutation(operation, false, settled),
    persistencePending: () => transactions.pending,
    canRegister: () => cloud.canRunAutomaticSync(),
    cloudOwner: () => cloud.cloudOwner(),
    isEditorDirty: () => editor.isDirty(),
    persist: (result, complete) => transactions.completePersistence(result, complete),
  })
  const race = new RaceGameCoordinator({
    soloDrift: new SoloDriftProgress(dependencies.cloudProgress, dependencies.careerDiagnosticStorage,
      dependencies.isOnline ?? (() => true), stateAccess),
    driftProofs: dependencies.driftProofs,
    startDriftDraft: layout => editor.startDraft(layout.routeKind, layout),
    editDriftTrack: track => wiring.dispatch({ type: 'select-track-for-edit', id: track.id }),
    driftBests: dependencies.driftBests,
    raceSession: dependencies.raceSession,
    driftOwner: () => driftPlayerId(dependencies.cloudProgress?.snapshot()),
    challengeOwner: () => dependencies.cloudProgress?.snapshot()?.userId,
    challengeEpoch: () => dependencies.cloudProgress?.accountEpoch?.(),
    readShopTrialConfig: () => readShopTrialConfig(dependencies.cloudProgress, dependencies.isOnline?.()),
    ...(dependencies.receivedGhosts ? { receivedGhosts: dependencies.receivedGhosts } : {}),
    ...(dependencies.localSigner ? { localSigner: dependencies.localSigner } : {}),
    isDestroyed: wiring.isDestroyed,
    lastRaceStore: dependencies.lastRaceStore,
    trackStore: dependencies.trackStore,
    geometry: dependencies.geometry,
    ranked,
    cloud,
    cupFlow: wiring.cupFlow,
    nearbyActive: () => wiring.nearbyFlow().activeRace,
    nearbyBusy: () => (dependencies.nearby?.snapshot()?.phase ?? 'idle') !== 'idle',
    recordNearbyQuestWin: () => wiring.nearbyFlow().recordNearbyQuestWin(),
    ...stateAccess,
    now,
    scoresForTracks: tracks => trackFlow.scoresForTracks(tracks),
    librarySnapshot: () => trackFlow.librarySnapshot(),
  })
  const garage = new GarageFlow({
    driftOwner: () => driftPlayerId(dependencies.cloudProgress?.snapshot()),
    feedback: dependencies.feedback,
    raceSession: dependencies.raceSession,
    preferencesStore: dependencies.preferencesStore,
    nearby: dependencies.nearby,
    cloud,
    nearbyActive: () => wiring.nearbyFlow().activeRace,
    rememberRace: () => race.rememberRace(),
    ...stateAccess,
  })
  return { identity, race, garage }
}

type PlayerCoordinators = ReturnType<typeof createPlayerCoordinators>

function initialEditor(track: Track | null) {
  return createEditorState(track?.points ?? [], track?.trees ?? [], track?.start, track?.terrain, track ?? {})
}

/** Initial state must exist before attaching nearby and navigation coordinators. */
export function createInitialAppState(dependencies: AppControllerDependencies, group: LibraryCoordinators, player: PlayerCoordinators): AppSnapshot {
  const { library, cloud, trackFlow } = group
  const { race } = player
  const tracks = library.list()
  const account = dependencies.cloudProgress?.snapshot()
  // New installations can race a built-in without persisting a legacy starter.
  const currentTrack = tracks.find(track => !track.drift) ?? OFFICIAL_COURSES[0]?.track ?? null
  return {
    mode: 'home',
    quests: cloud.gameplayQuests(),
    raceShopAppearances: cloud.raceShopAppearances(),
    cupPracticeAllowed: cloud.hasCupPractice(),
    playgroundAuthor: playgroundAuthor(account),
    driftAvailable: driftPlayerId(account) ? true : undefined,
    ...raceAgainTrackFields(race.resolveLastRace()?.track),
    cupProgress: dependencies.cupStore?.load() ?? { checkpoint: null, bestPlacement: null, lineup: DEFAULT_CUP_TRACK_IDS },
    paused: false,
    overlay: { type: 'none' },
    tracks,
    currentTrack,
    editor: initialEditor(currentTrack),
    editorUi: {
      tool: 'draw',
      surface: 'street',
      structure: 'overpass',
      terrainBrush: {
        mode: 'raise',
        radius: DEFAULT_TERRAIN_BRUSH_RADIUS,
      },
      grid: false,
      cameraRequest: null,
      selectedCrossing: null,
      selectedPoint: null,
    },
    preferences: dependencies.preferencesStore.load(),
    scoresByTrack: trackFlow.scoresForTracks(tracks),
    notice: null,
  }
}

export function createSessionCoordinators(dependencies: AppControllerDependencies, wiring: ControllerWiring, group: LibraryCoordinators, player: PlayerCoordinators) {
  const { stateAccess } = wiring
  const { library, transactions, cloud, editor, trackFlow } = group
  const { identity, race } = player
  const isOnline = () => dependencies.isOnline?.() ?? true
  const weekly = new WeeklyCupReader({ ...stateAccess, now: wiring.now, cloud: dependencies.cloudProgress,
    storage: dependencies.weeklyCupMenuStorage, isOnline })
  const cupFlow = new CupFlow({
    ...stateAccess, weekly, isOnline,
    tracks: () => library.list(),
    librarySnapshot: () => trackFlow.librarySnapshot(),
    goHome: () => wiring.dispatch({ type: 'go-home' }),
    rewardOwner: () => cloud.cloudOwner(),
    queueWeeklyReward: cup => cloud.queueWeeklyReward(cup),
    cupStore: dependencies.cupStore,
    cloud: dependencies.cloudProgress,
    nearby: dependencies.nearby,
    raceSession: dependencies.raceSession,
    geometry: dependencies.geometry,
  })
  const officialCup = new OfficialCupFlow({ ...stateAccess, cloud: dependencies.cloudProgress, race: dependencies.raceSession })
  const cupPractice = new CupPracticeFlow({ ...stateAccess, cloud: dependencies.cloudProgress, race: dependencies.raceSession })
  const cupTraining = new CupTrainingFlow({ ...stateAccess, cloud: dependencies.cloudProgress, race: dependencies.raceSession,
    geometry: dependencies.geometry, now: wiring.now, isOnline,
    nearbyBusy: () => (dependencies.nearby?.snapshot()?.phase ?? 'idle') !== 'idle' })
  const nearbyFlow = new NearbyGameCoordinator({
    nearby: dependencies.nearby,
    raceSession: dependencies.raceSession,
    library,
    trackStore: dependencies.trackStore,
    hasCloud: Boolean(dependencies.cloudProgress),
    ...stateAccess,
    dispatch: wiring.dispatch,
    librarySnapshot: () => trackFlow.librarySnapshot(),
    persist: (result, complete) => transactions.completePersistence(result, complete),
    discardPendingEditorSave: () => editor.discardPendingSave(),
    economyAvailable: () => cloud.economyAvailable(),
    recordQuestActivity: event => cloud.recordQuestActivity(event),
  })
  const navigation = new AppNavigation({
    preferencesStore: dependencies.preferencesStore,
    nearby: dependencies.nearby,
    library,
    trackFlow,
    editor,
    nearbyFlow,
    race,
    cupFlow,
    identity,
    cloud,
    hasPersonalSync: Boolean(dependencies.personalSync),
    ...stateAccess,
    dispatch: wiring.dispatch,
  })
  return { cupFlow, cupPractice, cupTraining, officialCup, nearbyFlow, navigation }
}
