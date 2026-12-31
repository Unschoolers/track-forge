import { driftSettings } from '@/ui/modals/driftEditorMenus'
import { createSavedTagEditor } from '@/ui/components/trackTags'
import { createEditorMenuModal } from '@/ui/modals/editorMenuModal'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import type { AppSnapshot } from '@/application/appState'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import type { Track } from '@/domain/model'

export function showEditorMenu(state: AppSnapshot, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>, actions: {
  close(): void
  share(track: Track): void
}) {
  const track = state.currentTrack
  const saved = track && !isSharedTrack(track) && !isSeededTrack(track) && state.tracks.some(item => item.id === track.id)
  return createEditorMenuModal(state.currentTrack?.name ?? 'NO TRACK', state.editor.environmentId, state.editor.routeKind, {
    close: actions.close,
    ...(state.driftEditor ? { drift: {
      settings: driftSettings(state, state.driftEditor, controller), ready: !state.driftEditor.issue,
    } } : {}),
    ...(state.editor.objectives ? { game: state.editor.objectives.kind } : {}),
    review: () => controller.dispatch({ type: 'open-editor-menu', section: 'review' }),
    setRouteKind: (routeKind) => controller.dispatch({ type: 'editor', command: { type: 'set-route-kind', routeKind } }),
    setEnvironment: environmentId => controller.dispatch({ type: 'editor', command: { type: 'set-environment', environmentId } }),
    share: () => {
      const track = controller.snapshot().currentTrack
      if (track) actions.share(track)
    },
    publish: !state.editor.objectives && state.currentTrack && !isSeededTrack(state.currentTrack) ? () => {
      const track = controller.snapshot().currentTrack
      if (track) controller.dispatch({ type: 'open-track-publication', track })
    } : undefined,
    save: () =>
      controller.dispatch({ type: 'save-current-track' }),
    race: () =>
      controller.dispatch(state.editor.objectives || state.driftEditor ? { type: 'test-drive-editor' } : { type: 'race-current-track' }),
    saveAs: () =>
      controller.dispatch({ type: 'open-track-name', purpose: 'save-as' }),
    tagEditor: saved ? createSavedTagEditor(track, tags =>
      controller.dispatch({ type: 'set-track-tags', id: track.id, tags })) : undefined,
    rename: () => controller.dispatch({ type: 'open-track-name', purpose: 'rename' }),
    home: () => controller.dispatch({ type: 'go-home' }),
  }, isSharedTrack(state.currentTrack))
}
