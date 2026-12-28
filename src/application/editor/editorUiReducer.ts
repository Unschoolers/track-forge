import {
  normalizeEditorSceneryChoice,
  type AppCommand,
  type EditorUiState,
} from '@/application/appState'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

const editorActions = [
  'set-split-status', 'request-split-action',
  'set-editor-scenery', 'select-editor-scenery', 'set-editor-tool', 'select-editor-crossing',
  'select-editor-point', 'set-editor-surface', 'set-editor-decoration', 'set-editor-structure',
  'set-editor-terrain-mode', 'set-editor-terrain-radius', 'toggle-editor-grid', 'request-editor-camera',
] as const satisfies readonly AppCommand['type'][]

export type EditorUiCommand = Extract<AppCommand, { readonly type: typeof editorActions[number] }>

export function isEditorUiCommand(command: AppCommand): command is EditorUiCommand {
  return editorActions.some(type => type === command.type)
}

/** Preserve the optional field when no scenery was selected. */
function clearScenerySelection(state: EditorUiState, keep = false): Pick<EditorUiState, 'selectedScenery'> {
  return keep || !state.selectedScenery ? {} : { selectedScenery: null }
}

function setSceneryBrush(
  state: EditorUiState,
  command: Extract<EditorUiCommand, { type: 'set-editor-scenery' }>,
  environmentId: TrackEnvironmentId,
): EditorUiState {
  const { sceneryVariant: _previousVariant, ...rest } = state
  const sceneryChoice = normalizeEditorSceneryChoice(command.choice, environmentId)
  const variant = sceneryChoice === command.choice && sceneryChoice !== 'erase-scenery' ? command.variant : undefined
  return {
    ...rest, sceneryChoice, ...clearScenerySelection(state),
    ...(variant === undefined ? {} : { sceneryVariant: variant }),
  }
}

/** Pure editor chrome transitions. The controller owns publishing and saving. */
export function reduceEditorUi(
  state: EditorUiState,
  command: EditorUiCommand,
  environmentId: TrackEnvironmentId,
): EditorUiState {
  switch (command.type) {
    case 'set-split-status':
      return { ...state, splitStatus: command.status }
    case 'request-split-action':
      return { ...state, splitRequest: { action: command.action, sequence: nextSequence(state) } }
    case 'select-editor-scenery':
      return state.tool === 'tree' ? { ...state, selectedScenery: command.target } : state
    case 'set-editor-scenery':
      return setSceneryBrush(state, command, environmentId)
    case 'set-editor-tool':
      return {
        ...state, tool: command.tool,
        ...clearScenerySelection(state, command.tool === 'tree'),
        ...(command.tool === 'select' ? {} : { selectedCrossing: null, selectedPoint: null }),
      }
    case 'select-editor-crossing':
      return {
        ...state,
        selectedCrossing: command.key,
        selectedPoint: command.key === null ? state.selectedPoint : null,
      }
    case 'select-editor-point':
      return {
        ...state,
        selectedPoint: command.index,
        selectedCrossing: command.index === null ? state.selectedCrossing : null,
      }
    default:
      return reduceEditorControls(state, command)
  }
}

type ControlCommand = Exclude<EditorUiCommand, {
  type: 'set-split-status' | 'request-split-action' | 'set-editor-tool' | 'set-editor-scenery' | 'select-editor-scenery' | 'select-editor-crossing' | 'select-editor-point'
}>

function reduceEditorControls(state: EditorUiState, command: ControlCommand): EditorUiState {
  switch (command.type) {
    case 'set-editor-surface':
      return { ...state, surface: command.surface }
    case 'set-editor-decoration':
      return { ...state, decoration: command.decoration }
    case 'set-editor-structure':
      return { ...state, structure: command.structure }
    case 'set-editor-terrain-mode':
      return { ...state, terrainBrush: { ...state.terrainBrush, mode: command.mode } }
    case 'set-editor-terrain-radius':
      return { ...state, terrainBrush: { ...state.terrainBrush, radius: command.radius } }
    case 'toggle-editor-grid':
      return { ...state, grid: !state.grid }
    case 'request-editor-camera':
      return {
        ...state,
        cameraRequest: {
          sequence: (state.cameraRequest?.sequence ?? 0) + 1,
          action: command.action,
        },
      }
  }
}

function nextSequence(state: EditorUiState): number {
  return (state.splitRequest?.sequence ?? 0) + 1
}
