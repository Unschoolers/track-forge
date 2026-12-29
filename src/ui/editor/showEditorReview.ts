import type { AppSnapshot } from '@/application/appState'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { createEditorReview } from '@/ui/modals/editorReview'
import { currentEditorGeometry } from './currentEditorGeometry'

export function showEditorReview(state: AppSnapshot, controller: Pick<UiControllerPort, 'dispatch'>, geometry: TrackGeometryService) {
  const close = () => controller.dispatch({ type: 'close-overlay' })
  return createEditorReview(state, currentEditorGeometry(geometry, state.editor), {
    close,
    show(position, index) {
      const current = state.editorUi.cameraRequest?.action
      const issueIndex = index ?? (typeof current === 'object' ? current.issueIndex : 0)
      close()
      controller.dispatch({ type: 'request-editor-camera', action: { issueIndex, position } })
    },
    tool(tool) {
      close()
      controller.dispatch({ type: 'set-editor-tool', tool })
    },
  })
}
