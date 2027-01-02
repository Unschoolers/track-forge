import { DEFAULT_BINDINGS, type DriverBindings } from '@/application/controls/driverBindings'
import { driftPresentation } from '@/application/editor/driftDraft'
import { createEditorState } from '@/domain/editor/editorState'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import { showEditorMenu } from '@/ui/editor/showEditorMenu'
import { asTrackId } from '@/domain/model'
import { createEditorChrome } from '@/ui/screens/editorChrome'
import { circuit } from '@/domain/race/driftLayouts'
import { createDriftModal } from '@/ui/modals/driftModal'
import { ARCADE_KINDS } from '@/domain/playground/arcade'
import { arcadePreview } from './arcade'
import { createTrackKindModal } from '@/ui/editor/trackKind'
import { editorReviewPreview } from './editorReview'
import { trainingPreview, sectorResultPreview } from './analysis'
import type { AppSnapshot } from '@/application/appState'
import { newQuestLedger } from '@/domain/progression/quests'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createRaceFlyover } from '@/ui/components/raceFlyover'
import { titleArtworkByCar, renderTitleCircuit } from '@/ui/components/titlePresentation'
import { createAppExitModal } from '@/ui/modals/appExitModal'
import { createEditorExitModal } from '@/ui/modals/editorExitModal'
import { createNameModal, createTrackDeleteModal } from '@/ui/modals/nameModal'
import type { OptionsTab } from '@/ui/modals/optionsContracts'
import { createOptionsModal } from '@/ui/modals/optionsModal'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createPlayerNameModal } from '@/ui/modals/playerNameModal'
import { createRaceSetupModal, createRaceSetupActions } from '@/ui/modals/raceSetupModal'
import { createResultsModal } from '@/ui/modals/resultsModal'
import { createTrackLibraryModal } from '@/ui/modals/trackLibraryModal'
import type { HomeMode } from '@/ui/screens/homeActions'
import { createHomeScreen } from '@/ui/screens/homeScreen'
import { menuCloud, unavailable } from './cloudFixture'
import template from '../../../index.html?raw'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { activate, menuState, noop, onDispose, track } from './fixtures'

const ghostSeconds = 74
const finished = { finished: true, score: 1366, bestSlide: 517, elapsed: 22.258, scoringSeconds: 8.24 }
const solo = { type: 'drift', solo: true, car: 'green', layout: circuit,
  bests: { green: { score: finished.score, elapsed: finished.elapsed } } } as const
const driftCourse = driftMasteryCourse(circuit)
const verifiedSolo = { stars: 3, bestScore: finished.score, soloBests: { green: finished.score }, clean: true, skill: true } as const
const driftMenu = (): AppSnapshot => ({ ...menuState(), career: {
  owner: 'preview', readOnly: false, error: null,
  progress: { totalXp: 750, mastery: {}, driftMastery: { [driftCourse]: verifiedSolo } },
} })
const timeout = { ...finished, finished: false, score: 639, elapsed: circuit.seconds }
const geometry = new TrackGeometryService()

const driftExample = { ...trackFromDriftLayout(circuit, 'Harbor Loop'), id: asTrackId('harbor-loop'),
  origin: 'local' as const, updatedAt: Date.now(), creator: { id: 'preview-driver', name: 'JulienQc' } }

function driftPreview(mode: 'save' | 'tools' | 'drawing' | 'blank') {
  const base = menuState()
  const course = mode === 'blank' ? { ...driftExample, points: [] } : driftExample
  const state = driftPresentation({ ...base, mode: 'editor', tracks: [course], currentTrack: course, cupPracticeAllowed: true,
    editor: createEditorState(course.points, course.trees, course.start, course.terrain, course) }, base)
  if (mode === 'save') return createNameModal({ ...state, overlay: { type: 'track-name', purpose: 'first-save', returnTo: { type: 'none' } } },
    { close: noop, submit: noop })
  if (mode === 'tools') return showEditorMenu(state, { snapshot: () => state, dispatch: noop }, { close: noop, share: noop })
  return createEditorChrome(state, {
    reverseDrift: noop, driftRules: noop, camera: noop, copyScenery: noop, dismissScenery: noop, editorViewport: undefined, tool: noop,
    surface: noop, texture: noop, zone: noop, decoration: noop, structure: noop, terrainMode: noop, terrainRadius: noop,
    scenery: noop, home: noop, race: noop, testDrive: noop, menu: noop, save: noop, load: noop, toggleGrid: noop, edit: noop,
  }, () => geometry.get(track))
}

function title() {
  const screen = new DOMParser().parseFromString(template, 'text/html').getElementById('title-screen')
  const artwork = screen?.querySelector<HTMLImageElement>('#title-artwork')
  const circuit = screen?.querySelector<HTMLElement>('#title-circuit')
  if (!screen || !artwork || !circuit) throw new Error('Missing title screen')
  artwork.src = titleArtworkByCar.blue
  screen.dataset.state = 'ready'
  delete screen.dataset.reveal
  screen.querySelector('#title-start')?.removeAttribute('hidden')
  for (const node of screen.querySelectorAll('#title-status, #title-progress')) node.setAttribute('hidden', '')
  renderTitleCircuit(circuit, track.name, geometry.get(track).path)
  return screen
}

function home(mode: HomeMode = 'solo') {
  return createHomeScreen({
    ...menuState(), driftAvailable: true, career: { owner: 'preview', readOnly: false, error: null, progress: { totalXp: 2400, mastery: {} } },
    quests: { ledger: newQuestLedger(Date.now()), error: null,
      ownedOutfits: ['blue:podium-racer'], equippedOutfits: { blue: 'blue:podium-racer' } },
  }, {
    bindArcade: update => update(ARCADE_KINDS.length, () => Promise.resolve()),
    geometry, lobby: { mode }, profile: noop, inbox: noop, unreadInbox: 3, friends: noop, pendingFriends: 2, options: noop, quests: noop,
    career: noop, race: noop, raceAgain: noop, nearby: noop, cup: noop, edit: noop, garage: noop,
    shop: noop, collection: noop, forgePass: noop, discover: noop, placeRacer: () => true,
  })
}

function options(tab: OptionsTab, connected = false, controls: Partial<AppSnapshot['preferences']> = {}) {
  const base = menuState()
  const state: AppSnapshot = {
    ...base, preferences: { ...base.preferences, ...controls }, overlay: { type: 'options', returnTo: 'home' },
  }
  let draft = DEFAULT_BINDINGS
  const actions = { close: noop, editAvatar: noop, editTopper: noop, editPlayerName: noop, preferences: noop,
    bindings: { read: () => draft, save: (value: DriverBindings) => { draft = value; return true } },
    setDifficulty: noop, setVolume: noop, previewVolume: noop }
  if (tab === 'updates') return createOptionsModal(state, actions, {
    requiredUpdate: true, availableUpdate: { version: 'preview', url: '', store: 'play' },
  })
  let cleanup = noop
  const panel = createOptionsModal(state, actions, connected ? {
    cloudProgress: menuCloud({ userId: 'menu-preview', accountKind: 'registered', progress: null }),
    syncDevice: unavailable, registerCloudPanelCleanup: dispose => { cleanup = dispose },
  } : { playOnline: noop })
  return onDispose(activate(panel, `options-tab-${tab}`), () => cleanup())
}

function library(purpose: 'edit' | 'race' | 'nearby-host', player = false) {
  const base = menuState()
  return createTrackLibraryModal({ ...base, driftAvailable: player ? true : undefined,
    tracks: player ? [driftExample, ...base.tracks] : base.tracks, overlay: { type: 'track-library', purpose } }, {
    drift: noop, selectForEdit: noop, selectForRace: noop, share: noop, publish: noop, discover: noop, toggleFavorite: noop,
    receiveNearby: noop, importFile: noop, delete: noop, close: noop, create: noop, setTags: noop, ghostTime: () => ghostSeconds,
  }, geometry)
}

function raceSetup() {
  const view = createRaceFlyover(track, geometry.get(track), 'blue', {
    lighting: 'day', ghost: true, playback: { elapsedSeconds: 0 },
  })
  const screen = createRaceSetupModal({ ...menuState(), overlay: { type: 'race-setup' } },
    createRaceSetupActions(noop, noop, true), ghostSeconds, { flyover: view.element })
  return onDispose(screen, view.destroy)
}

function results() {
  const cars = ['blue', 'red', 'green', 'yellow'] as const
  return createResultsModal({
    mode: 'normal', trackId: track.id, trackName: track.name, outcome: 'finished',
    playerPlace: 1, playerTime: ghostSeconds, newRecord: true, highScores: [], ghostSaved: true,
    standings: cars.map((car, i) => ({ car, id: car, player: !i, lap: 2, place: i + 1, finishTime: ghostSeconds + i })),
  }, {
    retry: noop, home: noop, garage: noop, exportRace: noop, changeTrack: noop, challengeFriend: noop,
    swap: { car: 'blue', select: noop }, raceBestGhost: noop,
  })
}

function playerName(edit: boolean) {
  const state = menuState()
  if (edit) return createPlayerNameModal({
    ...state, overlay: { type: 'player-name', returnTo: { type: 'options', returnTo: 'home' } },
  }, noop, noop)
  const { car, difficulty, audioEnabled, hapticsEnabled, dynamicZoomEnabled } = state.preferences
  return createPlayerNameModal({ ...state, preferences: { car, difficulty, audioEnabled, hapticsEnabled, dynamicZoomEnabled } },
    noop, noop, { playOnline: noop })
}

export const coreMenus = {
  home, 'home-tracks': () => activate(home(), 'tracks'), 'home-cup': () => home('cup'),
  'home-multiplayer': () => home('multiplayer'), 'home-arcade': () => home('arcade'), title,
  'nearby-drift-picker': () => activate(library('nearby-host', true), 'library-mode-drift'),
  'drift-picker': () => library('race', true), 'drift-workshop': () => library('edit', true),
  library: () => library('race'), 'library-filters': () => activate(library('race'), 'library-discovery-toggle'),
  workshop: () => library('edit'), 'race-setup': raceSetup,
  pause: () => createPauseModal({ resume: noop, restart: noop, garage: noop, options: noop, abandon: noop, exportRace: noop }),
  results, 'race-details': () => activate(results(), 'race-details'),
  'sector-practice': () => trainingPreview(true, noop), 'sector-result': sectorResultPreview,
  'training-results': () => trainingPreview(false), 'race-analysis': () => trainingPreview(true),
  'editor-menu': () => {
    const state: AppSnapshot = { ...menuState(), mode: 'editor', currentTrack: track,
      editor: createEditorState(track.points, track.trees, track.start, track.terrain, track) }
    return showEditorMenu(state, { snapshot: () => state, dispatch: noop }, { close: noop, share: noop })
  },
  arcade: () => arcadePreview(),
  'arcade-standings': () => arcadePreview('standings'),
  'drift-solo': () => createDriftModal({ ...solo }, { snapshot: driftMenu, dispatch: noop }, noop),
  'drift-finish': () => createDriftModal({ ...solo, result: { ...finished, newBest: true, previousBest: { score: 1130, elapsed: 23.4 },
    verification: { kind: 'confirmed', receipt: { raceId: 'preview', course: driftCourse, car: 'green', score: finished.score,
      stars: 3, newStars: 3, xp: 750, mastery: verifiedSolo } } } }, { snapshot: driftMenu, dispatch: noop }, noop),
  'drift-timeout': () => createDriftModal({ ...solo, result: timeout }, { snapshot: menuState, dispatch: noop }, noop),
  'drift-pause': () => createPauseModal({ drift: true, resume: noop, restart: noop, options: noop, abandon: noop }),
  'drift-only': () => activate(library('race', true), 'library-mode-drift'),
  'drift-templates': () => activate(activate(library('edit', true), 'library-mode-drift'), 'library-discovery-toggle'),
  'drift-filters': () => activate(library('race', true), 'library-discovery-toggle'),
  'race-filters': () => {
    const page = activate(library('race', true), 'library-mode-race')
    activate(page, 'library-discovery-toggle')
    return activate(page, 'library-filter-mine')
  },
  'drift-drawing': () => driftPreview('drawing'),
  'drift-blank': () => driftPreview('blank'),
  'drift-new': () => createTrackKindModal(noop, noop, false, noop),
  'drift-settings': () => driftPreview('save'),
  'drift-tools': () => driftPreview('tools'),
  drift: () => createDriftModal({ type: 'drift' }, { snapshot: menuState, dispatch: noop }, noop),
  'arcade-loading': () => arcadePreview('loading'),
  'arcade-empty': () => arcadePreview('empty'),
  'arcade-verifying': () => arcadePreview('verifying'),
  'arcade-best': () => arcadePreview('best'),
  'arcade-verified': () => arcadePreview('verified'),
  'arcade-retry': () => arcadePreview('retry'),
  'editor-new-track': () => createTrackKindModal(noop, noop, false),
  'editor-arcade-track': () => activate(createTrackKindModal(noop, noop, true), 'kind-point-to-point'),
  'editor-copy-track': () => activate(createNameModal({
    ...menuState(), playgroundAuthor: true, overlay: { type: 'track-name', purpose: 'save-as', returnTo: { type: 'editor-menu' } },
  }, { close: noop, submit: noop }), 'kind-point-to-point'),
  'editor-review': () => editorReviewPreview(true), 'editor-review-ready': () => editorReviewPreview(false),
  'editor-review-detail': () => editorReviewPreview(false),
  'editor-exit': () => createEditorExitModal({ save: noop, saveAs: noop, discard: noop, cancel: noop }),
  'track-name': () => createNameModal({
    ...menuState(), overlay: { type: 'track-name', purpose: 'first-save', returnTo: { type: 'editor-menu' } },
  }, { close: noop, submit: noop }),
  'track-delete': () => createTrackDeleteModal(track.name, noop, noop),
  'options-race': () => options('race'), 'options-audio': () => options('audio'),
  'options-display': () => options('display'), 'options-controls': () => options('controls'),
  'options-keyboard': () => activate(options('controls'), 'map-keyboard'),
  'options-gamepad': () => activate(options('controls'), 'map-gamepad'),
  'hud-wheel': () => activate(options('controls'), 'controlSize-custom'),
  'hud-buttons': () => activate(options('controls', false, { steeringLayout: 'buttons', pedalMode: 'manual' }), 'controlSize-custom'),
  'options-profile': () => options('profile'), 'update-required': () => options('updates'),
  'options-account': () => options('profile', true),
  'account-actions': () => activate(options('profile', true), 'cloud-account-menu'),
  'player-name': () => playerName(false), 'edit-name': () => playerName(true), 'app-exit': () => createAppExitModal(noop),
} satisfies Record<string, () => HTMLElement>
