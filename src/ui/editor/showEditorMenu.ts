import { createUiSurface, element } from '@/ui/dom'
import { createCarChoiceRow, updateCarPicker } from '@/ui/components/carPicker'
import { driftExport } from '@/ui/modals/driftEditorMenus'
import { createSavedTagEditor } from '@/ui/components/trackTags'
import { createEditorMenuModal } from '@/ui/modals/editorMenuModal'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { editorTestCar, type AppSnapshot } from '@/application/appState'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import type { Track } from '@/domain/model'

function testCarPicker(state: AppSnapshot, controller: Pick<UiControllerPort, 'dispatch'>) {
  const picker = createUiSurface('section', 'editor-test-car', 'dense')
  const choices = createCarChoiceRow(car => {
    updateCarPicker(choices, car, { showSummary: false })
    controller.dispatch({ type: 'select-editor-test-car', car })
  }, 'car-choice setup-choice')
  const label = 'Test car'
  choices.setAttribute('role', 'group')
  choices.setAttribute('aria-label', label)
  updateCarPicker(choices, editorTestCar(state), { showSummary: false })
  picker.append(element('h3', 'setup-label', label), choices)
  return picker
}

function driveSettings(state: AppSnapshot, controller: Pick<UiControllerPort, 'dispatch'>) {
  if (state.editor.objectives || isSharedTrack(state.currentTrack)) return []
  const controls = [testCarPicker(state, controller)]
  if (state.driftEditor && state.cupPracticeAllowed) controls.push(driftExport(state, state.driftEditor))
  return controls
}

export function showEditorMenu(state: AppSnapshot, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>, actions: {
  close(): void
  share(track: Track): void
}) {
  const track = state.currentTrack
  const saved = track && !isSharedTrack(track) && !isSeededTrack(track) && state.tracks.some(item => item.id === track.id)
  return createEditorMenuModal(state.currentTrack?.name ?? 'NO TRACK', state.editor.environmentId, state.editor.routeKind, {
    close: actions.close,
    driveSettings: driveSettings(state, controller),
    ...(state.driftEditor ? { drift: { ready: !state.driftEditor.issue } } : {}),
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
