import type { EditorState } from '@/domain/editor/editorState'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'

export function currentEditorGeometry(service: TrackGeometryService, editor: EditorState) {
  return service.get({
    routeKind: editor.routeKind,
    points: editor.points,
    splits: editor.splits,
    terrain: editor.terrain,
    ...(editor.start ? { start: editor.start } : {}),
  })
}
