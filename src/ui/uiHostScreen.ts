import { usesEditorApproach } from '@/application/race/raceSessionTypes'
import { createPartyHeader } from './party/partyHud'
import { createDriftHeader } from './screens/driftHud'
import { createPlaygroundHeader } from './playground/hud'
import { offerHomePromotion, showForgeShortcut } from './forgePassPresenter'
import { homePresentation } from './screens/homePresentation'
import type { UpdateGate } from './updateGate'
import { normalizeAvatarPlacements } from '@/application/avatarPlacement'
import type { HomeRacerMotion } from './screens/homeRacerMotion'
import { bindHomeDialogue } from './screens/homeDialogue'
import { bindHomeCupClock } from './screens/homePlay'
import type { HomeMode } from './screens/homeActions'
import { connectedZoneAt, withZoneDensity } from '@/domain/editor/zoneSelection'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type { AppSnapshot } from '@/application/appState'
import { currentEditorGeometry } from './editor/currentEditorGeometry'
import { createEditorChrome } from '@/ui/screens/editorChrome'
import { createHomeScreen, updateOptionsSyncBadge, type HomeSyncStatus } from '@/ui/screens/homeScreen'
import type { CloudAccount, CloudSyncInfo } from '@/application/progression/cloudProgress'
import { holdDriveMarker } from '@/ui/editor/drivePlacement'
import { createRaceHud } from '@/ui/screens/raceHud'
import { element } from '@/ui/dom'
import { hasCloudSyncFailure, hasPendingCloudSync } from '@/ui/components/cloudSyncStatus'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'
import type { createEditorDiagnosticsMemo } from '@/ui/editor/editorFrameControls'
import type { InboxIndicator } from '@/ui/components/inboxIndicator'

interface ScreenContext {
  controller: Pick<UiControllerPort, 'snapshot' | 'dispatch' | 'selectSeasonBackground'>
  runtime: Pick<UiRuntime, 'cloudProgress' | 'cloudSyncInfo' | 'subscribeCloudSync' | 'nearby' | 'feedback' | 'raceCameraRotation' | 'geometry' | 'raceSession' | 'raceControls' | 'editorViewport' | 'readPoster' | 'homeDialogue'>
  lobby: { mode?: HomeMode }
  unreadInbox: InboxIndicator['unread']
  pendingFriends: InboxIndicator['pendingFriends']
  availableUpdate: boolean
  arcade?: import('./screens/arcadeLauncher').ArcadeLauncher
  editorDiagnosticsMemo: ReturnType<typeof createEditorDiagnosticsMemo>
  setCleanup(cleanup: () => void): void
}

function homeSyncStatus(runtime: ScreenContext['runtime']): HomeSyncStatus {
  const cloud = runtime.cloudProgress
  if (!cloud) return 'none'
  const account = cloud.snapshot()
  const info = runtime.cloudSyncInfo?.()
  const connection = cloud.connectionDiagnostics?.()
  if (info?.busy) return account ? 'syncing' : 'connecting'
  if (hasCloudSyncFailure(info, connection)) return 'error'
  if (connection?.restorePending) return 'pending'
  if (cloud.requiresReconnect?.()) return 'error'
  if (hasPendingCloudSync(info)) return 'pending'
  return connectedSyncStatus(account, info)
}

// A connected account is not necessarily synchronized: setup, consent and a
// completed sync are distinct from connection health and active work.
function connectedSyncStatus(account: CloudAccount | undefined, info: CloudSyncInfo | undefined): HomeSyncStatus {
  if (!account) return 'none'
  if (!account.progress || (account.trackBackupsAllowed && !info?.enabled)) return 'connected'
  return info?.lastSuccess != null ? 'synced' : 'connected'
}

function bindHomeIndicators(
  screen: HTMLElement, context: ScreenContext, state: AppSnapshot, stopArcade?: () => void,
): void {
  const refresh = () => updateOptionsSyncBadge(screen, homeSyncStatus(context.runtime))
  refresh()
  const unsubscribe = context.runtime.subscribeCloudSync?.(refresh)
  const stopClock = bindHomeCupClock(screen)
  const stopDialogue = bindHomeDialogue(screen, state, context.runtime.homeDialogue)
  context.setCleanup(() => {
    unsubscribe?.()
    stopArcade?.()
    stopClock?.()
    stopDialogue?.()
  })
}

function raceActions(context: ScreenContext, state: AppSnapshot) {
  const setup = context.runtime.raceSession.snapshot().setup
  if (setup) {
    if (setup.party) return { header: createPartyHeader.bind(null, context.runtime.feedback) }
    if (setup.driftTrial) return { header: createDriftHeader }
  }
  if (!state.previewOrigin && !state.arcade) return {}
  if (setup?.arcade && context.arcade?.panel) return { header: context.arcade.panel.header }
  const edit = () => context.controller.dispatch({ type: 'exit-editor-test-drive' })
  const game = setup?.playground
  return game ? { edit, header: createPlaygroundHeader } : { edit }
}

export function createHostScreen(state: AppSnapshot, context: ScreenContext): HTMLElement {
  const home = () => context.controller.dispatch({ type: 'go-home' })
  const openLibrary = (purpose: 'edit' | 'race') => context.controller.dispatch({ type: 'open-track-library', purpose })
  if (state.mode !== 'home' || state.overlay.type !== 'none') context.runtime.homeDialogue?.leave()
  if (state.mode === 'home') {
    return createHostHomeScreen(state, context, openLibrary)
  } else if (state.mode === 'editor') {
    return createHostEditorScreen(state, context, home, openLibrary)
  } else {
    // Results cover the entire race HUD. Do not subscribe another hidden HUD
    // to the finishing-rival updates or bind its driving controls.
    if (state.overlay.type === 'results' && context.runtime.raceSession.snapshot().result) return element('div')
    const raceHud = createRaceHud(
      state,
      context.runtime.raceSession,
      context.runtime.raceControls,
      {
        ...raceActions(context, state),
        audio: context.runtime,
        pause: () =>
          context.controller.dispatch({
            type: state.paused ? 'resume-race' : 'pause-race',
          }),
      },
    )
    if (context.runtime.editorViewport && usesEditorApproach(context.runtime.raceSession.snapshot().setup)) {
      holdDriveMarker(raceHud.element, state, context.runtime.raceSession.snapshot(), context.runtime.editorViewport.camera)
    }
    context.setCleanup(() => raceHud.destroy())
    return raceHud.element
  }
}

export function mountHostScreen(
  root: HTMLElement, state: AppSnapshot, screen: HTMLElement, overlay: HTMLElement | undefined,
  context: { notices: HTMLElement; homeRacer: HomeRacerMotion; runtime: Pick<UiRuntime, 'cloudProgress'> },
): void {
  const nodes: Node[] = overlay?.dataset.requiredUpdate || overlay?.querySelector('[data-navigation-screen]') ? [] : [screen]
  if (overlay) nodes.push(overlay)
  nodes.push(context.notices)
  root.replaceChildren(...nodes)
  if (state.mode === 'home' && !overlay && state.overlay.type === 'none') {
    context.homeRacer.show(screen, state.quests, context.runtime.cloudProgress?.snapshot()?.userId)
  } else context.homeRacer.clear()
}

const mountedHomePresentations = new WeakMap<HTMLElement, ReturnType<typeof homePresentation>>()

/** Background account and Cup updates must not detach identical artwork, controls
 * or Liquid Glass lenses. Real visual and account changes still remount normally. */
export function reuseHostHome(
  root: HTMLElement, state: AppSnapshot, controller: UiControllerPort, runtime: UiRuntime, updates: UpdateGate,
): boolean {
  if (state.mode !== 'home' || state.overlay.type !== 'none') return false
  const screen = root.querySelector<HTMLElement>('[data-screen="home"]')
  const mounted = screen && mountedHomePresentations.get(screen)
  if (!screen || !mounted) return false
  const next = homePresentation(state, runtime.cloudProgress, {
    availableUpdate: Boolean(updates.available), canSelectBackground: Boolean(controller.selectSeasonBackground),
  })
  if (mounted.key !== next.key || mounted.track !== next.track) return false
  updateOptionsSyncBadge(screen, homeSyncStatus(runtime))
  updates.check()
  offerHomePromotion(state, controller, runtime.cloudProgress, () => root.contains(screen) && !updates.required)
  return true
}

function homeAccountActions(context: ScreenContext) {
  const account = context.runtime.cloudProgress?.snapshot()
  const guest = account?.accountKind === 'guest'
  return {
    guest,
    inbox: (guest || account?.inboxAllowed) ? () => context.controller.dispatch({ type: 'open-inbox' }) : undefined,
    friends: (guest || account?.friendsAllowed) ? (requests?: true) => context.controller.dispatch({ type: 'open-friends', ...(requests ? { requests } : {}) }) : undefined,
    unreadInbox: context.unreadInbox,
    pendingFriends: context.pendingFriends,
  }
}

function createHostHomeScreen(
  state: AppSnapshot,
  context: ScreenContext,
  openLibrary: (purpose: 'edit' | 'race') => void,
): HTMLElement {
  const selectBackground = context.controller.selectSeasonBackground?.bind(context.controller)
  let stopArcade: (() => void) | undefined
  if (state.overlay.type === 'arcade') context.lobby.mode = 'arcade'
  const screen = createHomeScreen(state, {
        bindArcade: update => {
          stopArcade = context.arcade?.bind(update, context.runtime.cloudProgress, context.controller, state)
        },
        ...homeAccountActions(context),
        lobby: context.lobby,
        geometry: context.runtime.geometry,
        profile: () => context.controller.dispatch({ type: 'open-options', returnTo: 'home', tab: 'profile' }),
        edit: () => openLibrary('edit'),
        race: () => openLibrary('race'),
        discover: context.runtime.cloudProgress ? () => context.controller.dispatch({ type: 'open-track-market' }) : undefined,
        nearby: context.runtime.nearby ? () => context.controller.dispatch({ type: 'open-nearby' }) : undefined,
        raceAgain: () => context.controller.dispatch({ type: 'race-again' }),
        cup: () => context.controller.dispatch({ type: 'open-cup' }),
        resumeCup: () => context.controller.dispatch({ type: 'resume-cup' }),
        ...(showForgeShortcut(state, context.runtime.cloudProgress) ? {
          forgePass: () => context.controller.dispatch({ type: 'open-forge-pass' }),
          readPoster: context.runtime.readPoster,
        } : {}),
        quests: () => context.controller.dispatch({ type: 'open-quests' }),
        career: () => context.controller.dispatch({ type: 'open-career' }),
        garage: () => context.controller.dispatch({ type: 'open-garage', returnTo: 'home' }),
        shop: () => context.controller.dispatch({ type: 'open-shop' }),
        collection: () => context.controller.dispatch({ type: 'open-collection' }),
        ...(selectBackground ? { selectBackground } : {}),
        placeRacer: placement => {
          const preferences = context.controller.snapshot().preferences
          const avatarPlacements = normalizeAvatarPlacements({ home: placement })
          context.controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, avatarPlacements } })
          return context.controller.snapshot().preferences.avatarPlacements === avatarPlacements
        },
        options: () =>
          context.controller.dispatch({
            type: 'open-options',
            returnTo: 'home',
            ...(homeSyncStatus(context.runtime) === 'error' ? { tab: 'profile' as const } : {}),
          }),
        updates: context.availableUpdate ? () =>
          context.controller.dispatch({
            type: 'open-options',
            returnTo: 'home',
            tab: 'updates',
          }) : undefined,
      })
  bindHomeIndicators(screen, context, state, stopArcade)
  if (state.overlay.type === 'none') mountedHomePresentations.set(screen, homePresentation(state, context.runtime.cloudProgress, {
    availableUpdate: context.availableUpdate, canSelectBackground: Boolean(selectBackground),
  }))
  return screen
}

function setSelectedZoneDensity(controller: ScreenContext['controller'], density: number): void {
  const { editor, editorUi } = controller.snapshot()
  if (!editorUi.zoneEditMode || !editorUi.selectedZone || editorUi.tool !== 'zone') return
  const zones = activeSceneryZones(editor)
  const changed = withZoneDensity(zones, connectedZoneAt(zones, editorUi.selectedZone), density)
  if (changed !== zones) controller.dispatch({ type: 'editor', command: { type: 'set-scenery-zones', zones: changed } })
}

function createHostEditorScreen(state: AppSnapshot, context: ScreenContext, home: () => void, openLibrary: (purpose: 'edit' | 'race') => void): HTMLElement {
  const geometry = () => currentEditorGeometry(context.runtime.geometry, state.editor)
  return createEditorChrome(state, {
          home,
          race: () => openLibrary('race'),
          testDrive: startIndex => context.controller.dispatch(startIndex === undefined
            ? { type: 'test-drive-editor' } : { type: 'test-drive-editor', startIndex }),
          editorViewport: context.runtime.editorViewport,
          menu: () => context.controller.dispatch({ type: 'open-editor-menu' }),
          review: () => context.controller.dispatch({ type: 'open-editor-menu', section: 'review' }),
          save: () =>
            context.controller.dispatch({
              type: 'save-current-track',
            }),
          load: () => openLibrary('edit'),
          reverseDrift: () => context.controller.dispatch({ type: 'editor', command: { type: 'reverse-track-direction' } }),
          driftRules: (seconds, laps) => context.controller.dispatch({ type: 'editor', command: { type: 'set-drift-rules', seconds, laps } }),
          arcadeTool: selection => context.controller.dispatch({ type: 'arcade-tool', ...(selection ? { selection } : {}) }),
          tool: (tool) =>
            context.controller.dispatch({
              type: 'set-editor-tool',
              tool,
            }),
          surface: (surface) =>
            context.controller.dispatch({
              type: 'set-editor-surface',
              surface,
            }),
          splitAction: (action) => context.controller.dispatch({ type: 'request-split-action', action }),
          texture: (brush) => context.controller.dispatch({ type: 'set-editor-texture', brush }),
          zone: (brush) => context.controller.dispatch({ type: 'set-editor-zone', brush }),
          zoneEditMode: enabled => context.controller.dispatch({ type: 'set-editor-zone-edit-mode', enabled }),
          zoneDensity: density => setSelectedZoneDensity(context.controller, density),
          decoration: (decoration) =>
            context.controller.dispatch({ type: 'set-editor-decoration', decoration }),
          structure: (structure) =>
            context.controller.dispatch({
              type: 'set-editor-structure',
              structure,
            }),
          terrainMode: (mode) =>
            context.controller.dispatch({
              type: 'set-editor-terrain-mode',
              mode,
            }),
          terrainRadius: (radius) =>
            context.controller.dispatch({
              type: 'set-editor-terrain-radius',
              radius,
            }),
          scenery: (choice, variant) =>
            context.controller.dispatch({ type: 'set-editor-scenery', choice, ...(variant === undefined ? {} : { variant }) }),
          camera: (action) =>
            context.controller.dispatch({
              type: 'request-editor-camera',
              action,
            }),
          toggleGrid: () =>
            context.controller.dispatch({
              type: 'toggle-editor-grid',
            }),
          copyScenery: copy => context.controller.dispatch({ type: 'set-editor-scenery-copy', copy }),
          dismissScenery: () =>
            context.controller.dispatch({ type: 'select-editor-scenery', target: null }),
          previewSceneryRotation: (target, rotation) =>
            context.controller.dispatch({ type: 'preview-scenery-rotation', target, rotation }),
          edit: (command) =>
            context.controller.dispatch({ type: 'editor', command }),
        }, geometry, context.editorDiagnosticsMemo)
}

