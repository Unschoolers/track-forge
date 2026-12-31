import { driftTool } from './driftDraft'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { editorToolAvailable } from '@/domain/editor/editorGeometry'
import { normalizeEditorSceneryChoice, type AppCommand, type AppSnapshot, type EditorUiState } from '@/application/appState'
import type { EditorSession } from '@/application/editor/editorSession'
import { clearSceneryCopy } from '@/application/editor/editorUiReducer'
import type { EditorCommand } from '@/domain/editor/editorState'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { normalizeSceneryTransform } from '@/domain/track/sceneryTransform'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

type EditState = Pick<AppSnapshot, 'editor' | 'editorUi' | 'currentTrack' | 'tracks'>
type EditPatch = Partial<Pick<AppSnapshot, 'editor' | 'editorUi' | 'mode' | 'currentTrack' | 'tracks' | 'notice'>>
const SCENERY_SELECTION_COMMANDS = new Set<EditorCommand['type']>(['set-tree-season', 'transform-scenery', 'move-tree', 'move-scenery-prop'])

/** Project a domain edit into application state without owning navigation or events. */
export function projectEditorCommand(
  state: EditState,
  session: Pick<EditorSession, 'apply'>,
  command: EditorCommand,
): EditPatch | null {
  const currentTrack = state.currentTrack
  if (!currentTrack) return null
  const result = session.apply(state.editor, currentTrack, command)
  if ('rejection' in result) return { notice: result.rejection }
  const { editor, track } = result
  if (editor === state.editor) return null
  const editorUi = editorControlsAfterEdit(state, editor, command.type)
  if (!track) return editorOnlyPatch(editorUi, editor, state)
  if (editor.objectives) return { editorUi, currentTrack: track, editor, notice: null }
  return {
    editorUi,
    mode: 'editor',
    currentTrack: track,
    tracks: state.tracks.map(entry => entry.id === track.id ? track : entry),
    editor,
    notice: null,
  }
}

export function editorControlsAfterEdit(state: EditState, editor: AppSnapshot['editor'], type: EditorCommand['type']) {
  const selection = state.editorUi.selectedScenery
  return selection && !SCENERY_SELECTION_COMMANDS.has(type) && (editor.trees !== state.editor.trees || editor.scenery !== state.editor.scenery)
    ? { ...state.editorUi, selectedScenery: null } : state.editorUi
}

function editorOnlyPatch(editorUi: EditorUiState, editor: AppSnapshot['editor'], state: EditState) {
  return editor.objectives !== state.editor.objectives ? { editor, editorUi, notice: null } : { editor, editorUi }
}

type RotationCommand = Extract<AppCommand, { type: 'preview-scenery-rotation' }>
type RotationState = Pick<AppSnapshot, 'mode' | 'overlay' | 'editorUi' | 'editor' | 'currentTrack' | 'sceneryRotationPreview'>
type RotationPatch = Pick<AppSnapshot, 'sceneryRotationPreview'>

/** Preview updates never touch the draft, history or persistence. */
export function projectSceneryRotation(state: RotationState, command: RotationCommand): RotationPatch | null {
  const { target, rotation } = command
  const { selectedScenery, tool } = state.editorUi
  if (state.mode !== 'editor' || state.overlay.type !== 'none' || tool !== 'tree' ||
      isSharedTrack(state.currentTrack) || selectedScenery?.type !== target.type || selectedScenery.index !== target.index) return null
  const item = target.type === 'tree' ? state.editor.trees[target.index] : state.editor.scenery[target.index]
  if (!item || (rotation !== null && !normalizeSceneryTransform({ rotation }))) return null
  if ((state.sceneryRotationPreview?.rotation ?? null) === rotation) return null
  return { sceneryRotationPreview: rotation === null ? null : { target, rotation } }
}

function isReadOnlyEditor(state: AppSnapshot): boolean {
  return state.mode === 'editor' && isSharedTrack(state.currentTrack)
}

function sceneryContextChanged(previous: AppSnapshot, state: AppSnapshot, tool: EditorUiState['tool'], readOnly: boolean): boolean {
  return state.mode !== 'editor' || tool !== 'tree' || readOnly ||
    state.currentTrack?.id !== previous.currentTrack?.id || state.editor.environmentId !== previous.editor.environmentId
}

function normalizeSceneryBrush(
  editorUi: EditorUiState,
  previousEnvironment: TrackEnvironmentId,
  environment: TrackEnvironmentId,
): EditorUiState {
  const choice = editorUi.sceneryChoice === undefined ? undefined : normalizeEditorSceneryChoice(editorUi.sceneryChoice, environment)
  if (choice === editorUi.sceneryChoice && (environment === previousEnvironment || editorUi.sceneryVariant === undefined)) return editorUi
  const { sceneryVariant: _previousVariant, ...rest } = editorUi
  return choice === undefined ? rest : { ...rest, sceneryChoice: choice }
}

/** Normalize editor presentation across mode and track transitions. */
export function normalizeEditorPresentation(previous: AppSnapshot, state: AppSnapshot): AppSnapshot {
  if (state.sceneryRotationPreview) state = { ...state, sceneryRotationPreview: null }
  let editorUi = editorTestCarContext(previous, state)
  const readOnly = isReadOnlyEditor(state)
  const leavingPreview = isReadOnlyEditor(previous) && !readOnly
  if (readOnly && editorUi.tool !== 'pan') {
    editorUi = { ...editorUi, tool: 'pan' }
  } else if ((leavingPreview && editorUi.tool === 'pan') ||
    (state.driftEditor && !driftTool(editorUi.tool)) || !editorToolAvailable(editorUi.tool, state.editor)) {
    editorUi = { ...editorUi, tool: 'draw' }
  }
  if (sceneryContextChanged(previous, state, editorUi.tool, readOnly)) {
    editorUi = clearSceneryCopy(editorUi)
    if (editorUi.selectedScenery) editorUi = { ...editorUi, selectedScenery: null }
  }
  editorUi = normalizeSceneryBrush(editorUi, previous.editor.environmentId, state.editor.environmentId)
  return normalizeZonePresentation(previous, state, editorUi)
}

function editorTestCarContext(previous: AppSnapshot, state: AppSnapshot): EditorUiState {
  const { editorUi } = state
  if (!editorUi.testCar) return editorUi
  const openedTrack = previous.currentTrack?.id !== state.currentTrack?.id && previous.overlay.type !== 'track-name'
  return state.mode !== 'editor' || openedTrack ? { ...editorUi, testCar: undefined } : editorUi
}

function normalizeZonePresentation(previous: AppSnapshot, state: AppSnapshot, editorUi: EditorUiState): AppSnapshot {
  const environmentChanged = previous.editor.environmentId !== state.editor.environmentId
  const trackChanged = previous.currentTrack?.id !== state.currentTrack?.id
  if (editorUi.zoneEditMode && (environmentChanged || trackChanged || state.mode !== 'editor' || editorUi.tool !== 'zone')) {
    editorUi = { ...editorUi, zoneEditMode: false, selectedZone: null }
  }
  if (environmentChanged && !trackChanged && previous.mode === 'editor' && state.mode === 'editor' && hiddenAppearance(previous)) {
    state = { ...state, notice: 'Previous environment paint and zones are hidden. Switch back to restore them.' }
  }
  return editorUi === state.editorUi ? state : { ...state, editorUi }
}

function hiddenAppearance(state: AppSnapshot): boolean {
  return Boolean(activeSceneryZones(state.editor).length || activeTexturePaint(state.editor).length)
}
