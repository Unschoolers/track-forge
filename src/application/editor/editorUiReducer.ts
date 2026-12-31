import {
  normalizeEditorSceneryChoice,
  type AppCommand,
  type EditorUiState,
} from '@/application/appState'
import type { ScenerySelection } from '@/domain/track/sceneryTransform'
import { sceneryKindBelongsToEnvironment, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'

const editorActions = [
  'select-editor-test-car', 'set-split-status', 'request-split-action',
  'set-editor-scenery', 'set-editor-scenery-copy', 'select-editor-scenery', 'set-editor-tool', 'select-editor-crossing',
  'select-editor-point', 'set-editor-surface', 'set-editor-decoration', 'set-editor-structure',
  'set-editor-zone', 'set-editor-zone-edit-mode', 'select-editor-zone', 'set-editor-texture', 'set-editor-terrain-mode', 'set-editor-terrain-radius', 'toggle-editor-grid', 'request-editor-camera',
] as const satisfies readonly AppCommand['type'][]

export type EditorUiCommand = Extract<AppCommand, { readonly type: typeof editorActions[number] }>

export function isEditorUiCommand(command: AppCommand): command is EditorUiCommand {
  return editorActions.some(type => type === command.type)
}

/** Preserve the optional field when no scenery was selected. */
function clearScenerySelection(state: EditorUiState, keep = false): Pick<EditorUiState, 'selectedScenery'> {
  return keep || !state.selectedScenery ? {} : { selectedScenery: null }
}

export function clearSceneryCopy(state: EditorUiState): EditorUiState {
  if (!state.sceneryCopy) return state
  const { sceneryCopy: _copy, ...rest } = state
  return rest
}

function setSceneryBrush(
  state: EditorUiState,
  command: Extract<EditorUiCommand, { type: 'set-editor-scenery' }>,
  environmentId: TrackEnvironmentId,
): EditorUiState {
  const { sceneryVariant: _previousVariant, ...rest } = clearSceneryCopy(state)
  const sceneryChoice = normalizeEditorSceneryChoice(command.choice, environmentId)
  const variant = sceneryChoice === command.choice && sceneryChoice !== 'erase-scenery' ? command.variant : undefined
  return {
    ...rest, arcadeTool: undefined, sceneryChoice, ...clearScenerySelection(state),
    ...(variant === undefined ? {} : { sceneryVariant: variant }),
  }
}

function setSceneryCopy(
  state: EditorUiState,
  copy: Extract<EditorUiCommand, { type: 'set-editor-scenery-copy' }>['copy'],
  environmentId: TrackEnvironmentId,
): EditorUiState {
  if (!copy) return clearSceneryCopy(state)
  if (state.tool !== 'tree' || ('kind' in copy && !sceneryKindBelongsToEnvironment(copy.kind, environmentId))) return state
  return { ...state, sceneryCopy: copy, ...clearScenerySelection(state) }
}

function selectScenery(state: EditorUiState, target: ScenerySelection | null): EditorUiState {
  if (state.tool !== 'tree') return state
  return { ...(target ? clearSceneryCopy(state) : state), selectedScenery: target }
}

function setEditorTool(state: EditorUiState, tool: EditorUiState['tool']): EditorUiState {
  return {
    ...(tool === state.tool ? state : clearSceneryCopy(state)), tool,
    ...(tool !== state.tool && state.arcadeTool ? { arcadeTool: undefined } : {}),
    ...clearScenerySelection(state, tool === 'tree'),
    ...(tool === 'select' ? {} : { selectedCrossing: null, selectedPoint: null }),
    ...(tool !== 'zone' && state.zoneEditMode ? { zoneEditMode: false, selectedZone: null } : {}),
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
      return selectScenery(state, command.target)
    case 'set-editor-scenery':
      return setSceneryBrush(state, command, environmentId)
    case 'set-editor-scenery-copy':
      return setSceneryCopy(state, command.copy, environmentId)
    case 'set-editor-tool':
      return setEditorTool(state, command.tool)
    case 'select-editor-crossing':
      return {
        ...state,
        selectedCrossing: command.key,
        selectedPoint: command.key === null ? state.selectedPoint : null,
      }
    case 'set-editor-zone':
    case 'set-editor-zone-edit-mode':
    case 'select-editor-zone':
      return reduceZoneUi(state, command)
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
  type: 'set-editor-zone' | 'set-editor-zone-edit-mode' | 'select-editor-zone' | 'set-split-status' | 'request-split-action' | 'set-editor-tool' | 'set-editor-scenery' | 'set-editor-scenery-copy' | 'select-editor-scenery' | 'select-editor-crossing' | 'select-editor-point'
}>

function reduceEditorControls(state: EditorUiState, command: ControlCommand): EditorUiState {
  switch (command.type) {
    case 'select-editor-test-car':
      return { ...state, testCar: command.car }
    case 'set-editor-surface':
      return { ...state, surface: command.surface }
    case 'set-editor-texture':
      return { ...state, textureBrush: command.brush }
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

type ZoneUiCommand = Extract<EditorUiCommand, { type: 'set-editor-zone' | 'set-editor-zone-edit-mode' | 'select-editor-zone' }>

function reduceZoneUi(state: EditorUiState, command: ZoneUiCommand): EditorUiState {
  switch (command.type) {
    case 'set-editor-zone':
      return { ...state, zoneBrush: command.brush, ...(state.zoneEditMode ? { zoneEditMode: false, selectedZone: null } : {}) }
    case 'set-editor-zone-edit-mode':
      return { ...state, zoneEditMode: command.enabled, selectedZone: null }
    case 'select-editor-zone':
      return state.zoneEditMode ? { ...state, selectedZone: command.target } : state
  }
}

function nextSequence(state: EditorUiState): number {
  return (state.splitRequest?.sequence ?? 0) + 1
}
