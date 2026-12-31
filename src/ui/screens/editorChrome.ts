import { driftDock, driftStatus } from '@/ui/editor/driftDock'
import { arcadeDock, objectLabel } from '@/ui/editor/arcadeDock'
import type { ArcadeTool } from '@/application/appState'
import type { ZoneBrush } from '@/domain/editor/zoneBrush'
import type { TextureBrush } from '@/domain/track/texturePaint'
import type { RoadDecorationBrush } from '@/domain/track/roadDecoration'
import type { ScenerySelection, SceneryVariant } from '@/domain/track/sceneryTransform'
import type { AppSnapshot, EditorSceneryChoice } from '@/application/appState'
import type { TerrainBrushRadius } from '@/domain/config'
import type {
  EditorCameraAction,
  EditorSurface,
  EditorTool,
} from '@/domain/editor/editorGeometry'
import type { SceneryProp } from '@/domain/track/trackEnvironment'
import { sceneryCopyDock } from '@/ui/editor/sceneryVariants'
import type { RoadStructure, Tree } from '@/domain/model'
import type { TerrainBrushMode } from '@/domain/editor/terrainBrush'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { isSharedTrack } from '@/domain/track/trackAccess'
import type { UiRuntime } from '@/ui/uiHostPorts'
import { bindDrivePlacement } from '@/ui/editor/drivePlacement'
import { createEditorContextDock } from '@/ui/editor/editorContextDock'
import {
  createEditorDiagnostics,
  createEditorHistoryActions,
  createEditorStatus,
  createEditorTopbar,
  createEditorTrackActions,
  type EditorDiagnosticsMemo,
  type EditorFrameActions,
} from '@/ui/editor/editorFrameControls'
import { createEditorSelectionPanels, createSceneryInspector } from '@/ui/editor/editorSelectionPanels'
import { createEditorToolPalette } from '@/ui/editor/editorToolPalette'
import { element } from '@/ui/dom'

export interface EditorChromeActions extends EditorFrameActions {
  readonly reverseDrift: () => void
  readonly driftRules: (seconds: number, laps: number) => void
  readonly arcadeTool?: (selection?: ArcadeTool) => void
  readonly copyScenery: (copy: Tree | SceneryProp | null) => void
  readonly editorViewport: UiRuntime['editorViewport']
  readonly dismissScenery: () => void
  readonly previewSceneryRotation?: (target: ScenerySelection, rotation: number | null) => void
  readonly tool: (tool: EditorTool) => void
  readonly surface: (surface: EditorSurface) => void
  readonly splitAction?: (action: 'cancel' | 'remove') => void
  readonly texture: (brush: TextureBrush) => void
  readonly zone: (brush: ZoneBrush) => void
  readonly zoneEditMode?: (enabled: boolean) => void
  readonly zoneDensity?: (density: number) => void
  readonly decoration: (decoration: RoadDecorationBrush) => void
  readonly structure: (structure: RoadStructure) => void
  readonly terrainMode: (mode: TerrainBrushMode) => void
  readonly terrainRadius: (radius: TerrainBrushRadius) => void
  readonly scenery: (choice: EditorSceneryChoice, variant?: SceneryVariant) => void
  readonly camera: (action: EditorCameraAction) => void
}

/** Composes one editor DOM path whose CSS adapts it for desktop and mobile. */
export function createEditorChrome(
  state: AppSnapshot,
  actions: EditorChromeActions,
  getGeometry: () => TrackGeometry,
  diagnosticsMemo?: EditorDiagnosticsMemo,
): HTMLElement {
  const screen = element('section', 'screen editor-screen')
  screen.dataset.screen = 'editor'
  screen.dataset.editorTool = state.editorUi.tool
  const readOnly = isSharedTrack(state.currentTrack)
  screen.append(createEditorTopbar(state, actions))
  if (!readOnly) screen.append(createEditorToolPalette(state, actions))
  const draft = state.driftEditor
  screen.append(createEditorHistoryActions(state, actions, readOnly))
  connectDrawers(screen)
  if (draft && readOnly) {
    screen.append(driftStatus(state, draft), createEditorTrackActions(actions, true, false))
    return screen
  }
  if (draft) {
    screen.append(driftStatus(state, draft))
    screen.dataset.editorGame = 'drift'
    const dock = ['tree', 'texture', 'zone'].includes(state.editorUi.tool)
      ? editorToolDock(state, actions)
      : driftDock(state.editor.routeKind, draft, actions.driftRules)
    screen.dataset.editorDockLayout = dock.dataset.layout
    screen.append(dock, createEditorTrackActions(actions, false, !draft.issue, {
      label: 'Flip', icon: 'reverse', action: 'drift-reverse', playLabel: 'Play Drift', open: actions.reverseDrift,
    }))
    return screen
  }
  const geometry = getGeometry()
  screen.append(createEditorStatus(state, geometry, actions.camera))
  if (readOnly) {
    screen.append(createEditorTrackActions(actions, true, false))
    return screen
  }
  addEditableTools(screen, state, actions, geometry)
  const game = state.editor.objectives
  const drive = screen.querySelector<HTMLButtonElement>('[data-action="editor-test-drive"]')
  if (!game && drive && !drive.disabled && actions.editorViewport) {
    bindDrivePlacement({ screen, drive, geometry, state, ...actions.editorViewport, start: actions.testDrive })
  }
  const diagnostics = createEditorDiagnostics(state, actions, geometry, diagnosticsMemo)
  if (diagnostics) screen.append(diagnostics)
  return screen
}

function editorToolDock(state: AppSnapshot, actions: EditorChromeActions) {
  return state.editorUi.sceneryCopy
    ? sceneryCopyDock(state.editorUi.sceneryCopy, () => actions.copyScenery(null))
    : createSceneryInspector(state, actions) ?? createEditorContextDock(state, actions)
}

function buildEditorDock(state: AppSnapshot, actions: EditorChromeActions, geometry: TrackGeometry) {
  const baseDock = editorToolDock(state, actions)
  const game = state.editor.objectives
  return game && !state.editorUi.selectedScenery && !state.editorUi.sceneryCopy ? arcadeDock(baseDock, state, geometry, actions) : baseDock
}

function addEditableTools(screen: HTMLElement, state: AppSnapshot, actions: EditorChromeActions, geometry: TrackGeometry) {
  const dock = buildEditorDock(state, actions, geometry)
  const game = state.editor.objectives
  if (game) screen.dataset.editorGame = game.kind
  const shortcut = game && {
    icon: 'arcade' as const, action: 'game-objects', label: objectLabel(game), playLabel: 'Play mini-game',
    open: () => actions.arcadeTool?.(game.kind === 'time-bomb'
      ? { mode: 'times', index: 0 } : { mode: 'objects', index: -1 }),
  }
  screen.dataset.editorDockLayout = dock.dataset.layout
  screen.append(dock, createEditorTrackActions(actions, false, state.editor.points.length > 1 || game?.kind === 'coin-rush', shortcut), ...createEditorSelectionPanels(state, actions, geometry))
}

function connectDrawers(screen: HTMLElement) {
  const drawers = [...screen.querySelectorAll<HTMLDetailsElement>('.editor-toolbox-drawer, .editor-view-drawer')]
  for (const drawer of drawers) {
    drawer.querySelector('summary')?.addEventListener('click', () => {
      if (drawer.open) return
      for (const other of drawers) if (other !== drawer) other.open = false
    })
  }
}
