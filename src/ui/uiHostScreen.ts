import { normalizeAvatarPlacements } from '@/application/avatarPlacement'
import type { AppSnapshot } from '@/application/appState'
import { createEditorChrome } from '@/ui/screens/editorChrome'
import { createHomeScreen } from '@/ui/screens/homeScreen'
import { createRaceHud } from '@/ui/screens/raceHud'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'
import type { createEditorDiagnosticsMemo } from '@/ui/editor/editorFrameControls'
import type { InboxIndicator } from '@/ui/components/inboxIndicator'

interface ScreenContext {
  controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>
  runtime: Pick<UiRuntime, 'cloudProgress' | 'nearby' | 'geometry' | 'raceSession' | 'raceControls'>
  unreadInbox: InboxIndicator['unread']
  availableUpdate: boolean
  editorDiagnosticsMemo: ReturnType<typeof createEditorDiagnosticsMemo>
  setCleanup(cleanup: () => void): void
}

export function createHostScreen(state: AppSnapshot, context: ScreenContext): HTMLElement {
  const home = () => context.controller.dispatch({ type: 'go-home' })
  const openLibrary = (purpose: 'edit' | 'race') => context.controller.dispatch({ type: 'open-track-library', purpose })
  if (state.mode === 'home') {
    return createHomeScreen(state, {
          edit: () => openLibrary('edit'),
          race: () => openLibrary('race'),
          discover: context.runtime.cloudProgress ? () => context.controller.dispatch({ type: 'open-track-market' }) : undefined,
          nearby: context.runtime.nearby || context.runtime.cloudProgress ? () => context.controller.dispatch({ type: 'open-nearby' }) : undefined,
          raceAgain: () => context.controller.dispatch({ type: 'race-again' }),
          cup: () => context.controller.dispatch({ type: 'open-cup' }),
          resumeCup: () => context.controller.dispatch({ type: 'resume-cup' }),
          quests: () => context.controller.dispatch({ type: 'open-quests' }),
          inbox: context.runtime.cloudProgress?.snapshot()?.inboxAllowed ? () => context.controller.dispatch({ type: 'open-inbox' }) : undefined,
          friends: context.runtime.cloudProgress?.snapshot()?.friendsAllowed ? () => context.controller.dispatch({ type: 'open-friends' }) : undefined,
          unreadInbox: context.unreadInbox,
          garage: () => context.controller.dispatch({ type: 'open-garage', returnTo: 'home' }),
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
            }),
          updates: context.availableUpdate ? () =>
            context.controller.dispatch({
              type: 'open-options',
              returnTo: 'home',
              tab: 'updates',
            }) : undefined,
        })
  } else if (state.mode === 'editor') {
    const geometry = context.runtime.geometry.get({
      routeKind: state.editor.routeKind,
      points: state.editor.points,
      terrain: state.editor.terrain,
      ...(state.editor.start ? { start: state.editor.start } : {}),
    })
    return createEditorChrome(state, {
            home,
            race: () => openLibrary('race'),
            menu: () =>
              context.controller.dispatch({ type: 'open-editor-menu' }),
            save: () =>
              context.controller.dispatch({
                type: 'save-current-track',
              }),
            load: () => openLibrary('edit'),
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
            scenery: (choice) =>
              context.controller.dispatch({ type: 'set-editor-scenery', choice }),
            camera: (action) =>
              context.controller.dispatch({
                type: 'request-editor-camera',
                action,
              }),
            toggleGrid: () =>
              context.controller.dispatch({
                type: 'toggle-editor-grid',
              }),
            dismissScenery: () =>
              context.controller.dispatch({ type: 'select-editor-scenery', target: null }),
            previewSceneryRotation: (target, rotation) =>
              context.controller.dispatch({ type: 'preview-scenery-rotation', target, rotation }),
            edit: (command) =>
              context.controller.dispatch({ type: 'editor', command }),
          }, geometry, context.editorDiagnosticsMemo)
  } else {
    const raceHud = createRaceHud(
      state,
      context.runtime.raceSession,
      context.runtime.raceControls,
      {
        pause: () =>
          context.controller.dispatch({
            type: state.paused ? 'resume-race' : 'pause-race',
          }),
      },
    )
    context.setCleanup(() => raceHud.destroy())
    return raceHud.element
  }
}
