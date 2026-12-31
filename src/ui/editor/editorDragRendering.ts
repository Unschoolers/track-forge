import { objects } from '@/domain/editor/arcadeObjectives'
import type { AppSnapshot, EditorUiState } from '@/application/appState'

/** The DOM has no live point-coordinate display during a select gesture.
 * Preserve it while only the road position changes; refresh diagnostics and
 * selection panels at gesture end, and never defer menus or other UI changes. */
export function deferEditorDragChrome(previous: AppSnapshot | undefined, next: AppSnapshot): boolean {
  if (!previous || !isUncoveredEditor(previous) || !isUncoveredEditor(next) ||
    !next.editor.gestureStart || previous.editor.gestureStart !== next.editor.gestureStart ||
    !dragPositionChanged(previous, next) ||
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

function dragPositionChanged(previous: AppSnapshot, next: AppSnapshot): boolean {
  if (previous.editorUi.tool !== next.editorUi.tool) return false
  if (next.driftEditor && next.driftEditor === previous.driftEditor && next.editorUi.tool === 'draw') {
    return next.editor.points !== previous.editor.points
  }
  if (next.editorUi.tool === 'select') {
    return next.editor.points !== previous.editor.points && next.editor.points.length === previous.editor.points.length
  }
  if (next.editorUi.arcadeTool?.mode !== 'objects' || previous.editorUi.arcadeTool !== next.editorUi.arcadeTool) return false
  const before = previous.editor.objectives
  const after = next.editor.objectives
  if (before === after || !before || !after) return false
  return objects(before).length === objects(after).length
}

function isUncoveredEditor(state: AppSnapshot): boolean {
  return state.mode === 'editor' && state.overlay.type === 'none'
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
