import type { AppSnapshot, EditorUiState } from '@/application/appState'

/** The DOM has no live point-coordinate display during a select gesture.
 * Preserve it while only the road position changes; refresh diagnostics and
 * selection panels at gesture end, and never defer menus or other UI changes. */
export function deferEditorDragChrome(previous: AppSnapshot | undefined, next: AppSnapshot): boolean {
  if (!previous || !isUncoveredSelectEditor(previous) || !isUncoveredSelectEditor(next) ||
    !next.editor.gestureStart || previous.editor.gestureStart !== next.editor.gestureStart ||
    next.editor.points === previous.editor.points ||
    next.editor.points.length !== previous.editor.points.length ||
    next.notice !== previous.notice || next.preferences !== previous.preferences ||
    changedTrackOrScenery(previous, next)) return false
  return sameEditorControls(previous.editorUi, next.editorUi)
}

function sameEditorControls(a: EditorUiState, b: EditorUiState): boolean {
  return a.sceneryCopy === b.sceneryCopy && a.sceneryChoice === b.sceneryChoice && a.sceneryVariant === b.sceneryVariant && a.surface === b.surface &&
    a.structure === b.structure && a.terrainBrush === b.terrainBrush &&
    a.grid === b.grid && a.cameraRequest === b.cameraRequest &&
    a.selectedPoint === b.selectedPoint && a.selectedCrossing === b.selectedCrossing
}

function isUncoveredSelectEditor(state: AppSnapshot): boolean {
  return state.mode === 'editor' && state.overlay.type === 'none' && state.editorUi.tool === 'select'
}

function changedTrackOrScenery(previous: AppSnapshot, next: AppSnapshot): boolean {
  return next.currentTrack?.id !== previous.currentTrack?.id ||
    next.currentTrack?.name !== previous.currentTrack?.name ||
    next.currentTrack?.lighting !== previous.currentTrack?.lighting ||
    next.editor.terrain !== previous.editor.terrain ||
    next.editor.trees !== previous.editor.trees ||
    next.editor.scenery !== previous.editor.scenery ||
    next.editor.start !== previous.editor.start ||
    next.editor.recoveryCheckpoints !== previous.editor.recoveryCheckpoints ||
    next.editor.routeKind !== previous.editor.routeKind ||
    next.editor.environmentId !== previous.editor.environmentId
}
