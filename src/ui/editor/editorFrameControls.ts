import { GAMES } from '@/ui/playground/catalog'
import type { AppSnapshot } from '@/application/appState'
import type { EditorCommand } from '@/domain/editor/editorState'
import { zoneBrushForEnvironment } from '@/domain/editor/zoneBrush'
import { ERASE_TEXTURE } from '@/domain/track/texturePaint'
import { supportsSceneryZones } from '@/domain/track/sceneryZones'
import { circuitWithinSnapRange, type EditorCameraAction } from '@/domain/editor/editorGeometry'
import { analyzeTrack } from '@/domain/track/trackDiagnostics'
import type { TrackDiagnostic } from '@/domain/track/trackDiagnostics'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { editorIssues, openStrokeHint } from '@/application/editor/editorIssues'
import { MINIMUM_EDITOR_SPRINT_LENGTH, type TrackIssue } from '@/domain/track/trackValidation'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { button, createUiSurface, element } from '@/ui/dom'
import { editorIcon, editorIconButton, type EditorIcon } from '@/ui/editor/editorIcons'
import { zoneBrushInfo } from '@/presentation/environments/zones'

export interface EditorFrameActions {
  readonly home: () => void
  readonly race: () => void
  readonly testDrive: (startIndex?: number) => void
  readonly menu: () => void
  readonly review?: () => void
  readonly save: () => void
  readonly load: () => void
  readonly camera: (action: EditorCameraAction) => void
  readonly toggleGrid: () => void
  readonly edit: (command: EditorCommand) => void
}

export interface EditorDiagnosticsMemo {
  get(
    state: Pick<AppSnapshot, 'currentTrack' | 'editor'>,
    geometry: TrackGeometry,
  ): readonly TrackDiagnostic[]
  clear(): void
}

/** Keeps the latest analysis for one editor chrome lifetime. */
export function createEditorDiagnosticsMemo(): EditorDiagnosticsMemo {
  let previous: {
    readonly track: AppSnapshot['currentTrack']
    readonly points: AppSnapshot['editor']['points']
    readonly trees: AppSnapshot['editor']['trees']
    readonly terrain: AppSnapshot['editor']['terrain']
    readonly start: AppSnapshot['editor']['start']
    readonly routeKind: AppSnapshot['editor']['routeKind']
    readonly geometry: TrackGeometry
    readonly diagnostics: readonly TrackDiagnostic[]
  } | undefined

  const analyze = (
    state: Pick<AppSnapshot, 'currentTrack' | 'editor'>,
    geometry: TrackGeometry,
  ): readonly TrackDiagnostic[] => {
    const currentTrack = state.currentTrack
    if (!currentTrack) return []
    return analyzeTrack(editorDiagnosticTrack(state, currentTrack), geometry)
  }

  return {
    clear() {
      previous = undefined
    },
    get(state, geometry) {
      const { currentTrack, editor } = state
      if (!currentTrack) return []
      if (
        previous?.track === currentTrack &&
        previous.points === editor.points &&
        previous.trees === editor.trees &&
        previous.terrain === editor.terrain &&
        previous.start === editor.start &&
        previous.routeKind === editor.routeKind &&
        previous.geometry === geometry
      ) {
        return previous.diagnostics
      }

      const diagnostics = analyze(state, geometry)
      previous = {
        track: currentTrack,
        points: editor.points,
        trees: editor.trees,
        terrain: editor.terrain,
        start: editor.start,
        routeKind: editor.routeKind,
        geometry,
        diagnostics,
      }
      return diagnostics
    },
  }
}

function editorDiagnosticTrack(
  state: Pick<AppSnapshot, 'currentTrack' | 'editor'>,
  currentTrack: NonNullable<AppSnapshot['currentTrack']>,
) {
  return {
    ...currentTrack,
    routeKind: state.editor.routeKind,
    points: state.editor.points,
    trees: state.editor.trees,
    terrain: state.editor.terrain,
    ...(state.editor.start ? { start: state.editor.start } : {}),
  }
}

export function createEditorTopbar(
  state: Pick<AppSnapshot, 'currentTrack'> & Partial<Pick<AppSnapshot, 'editor' | 'driftEditor'>>,
  actions: Pick<EditorFrameActions, 'home' | 'menu'>,
): HTMLElement {
  const topbar = element('header', 'topbar')
  const game = state.editor?.objectives
  const title = element('span', 'topbar-title', state.currentTrack?.name ?? 'NO TRACK')
  if (state.driftEditor) title.prepend(element('small', 'editor-game-name', 'Drift'))
  if (game) title.prepend(element('small', 'editor-game-name', GAMES[game.kind].name))
  topbar.append(
    editorIconButton('home', 'home', 'Home', actions.home),
    title,
    editorIconButton('menu', 'editor-menu', 'Editor menu', actions.menu),
  )
  return topbar
}

export function createEditorHistoryActions(
  state: Pick<AppSnapshot, 'editorUi' | 'driftEditor'>,
  actions: Pick<EditorFrameActions, 'camera' | 'edit' | 'toggleGrid' | 'review'>,
  readOnly = false,
): HTMLElement {
  const history = element('div', 'history-actions')
  history.setAttribute('aria-label', readOnly ? 'View tools' : 'History and view tools')
  if (!readOnly) {
    const undo = editorIconButton('undo', 'undo', 'Undo', () => actions.edit({ type: 'undo' }))
    const redo = editorIconButton('redo', 'redo', 'Redo', () => actions.edit({ type: 'redo' }))
    undo.append(element('span', 'editor-action-label', 'Undo'))
    redo.append(element('span', 'editor-action-label', 'Redo'))
    history.append(undo, redo)
  }

  const drawer = element('details', 'editor-view-drawer')
  const summary = element('summary', 'editor-view-summary')
  summary.append(editorIcon('fit'), element('span', '', 'VIEW'))
  const choices = element('div', 'editor-view-items')
  const expandable = !readOnly && !state.driftEditor
  const viewActions = [
    editorIconButton('zoom-in', 'zoom-in', 'Zoom in', () => actions.camera('zoom-in')),
    editorIconButton('zoom-out', 'zoom-out', 'Zoom out', () => actions.camera('zoom-out')),
    editorIconButton('fit', 'fit-track', 'Fit track', () => actions.camera('fit')),
    ...(expandable ? [editorIconButton('expand', 'expand-track', 'Expand track 2×',
      () => actions.edit({ type: 'expand', factor: 2 }))] : []),
    editorIconButton('grid', 'toggle-grid', 'Toggle grid', actions.toggleGrid,
      `icon-button${state.editorUi.grid ? ' active' : ''}`),
  ]
  const labels = ['Zoom +', 'Zoom −', 'Fit track', ...(expandable ? ['Expand 2×'] : []), 'Grid']
  viewActions.forEach((control, index) => {
    control.append(element('span', 'editor-action-label', labels[index] ?? 'View'))
    choices.append(control)
  })
  if (expandable && actions.review) {
    const review = editorIconButton('zone', 'editor-review', 'Review track', actions.review)
    review.append(element('span', 'editor-action-label', 'Review'))
    choices.append(review)
  }
  drawer.append(summary, choices)
  history.append(drawer)
  return history
}

function issueStatus(
  issues: readonly TrackIssue[],
  selected: number,
  notice: string | null,
  camera: EditorFrameActions['camera'],
): HTMLElement {
  const index = selected < issues.length ? selected : 0
  const issue = issues[index]
  const panel = createUiSurface('div', 'status-pill editor-issue')
  const copy = element('div', 'editor-issue-copy')
  if (notice && notice !== issue?.message) {
    const context = element('span', '', notice)
    context.setAttribute('role', 'status')
    copy.append(context)
  } else copy.setAttribute('role', 'status')
  copy.append(
    element('strong', '', issues.length > 1 ? `Issue ${index + 1} of ${issues.length}` : 'Track issue'),
    element('span', '', issue?.message),
  )
  panel.append(copy)
  if (issue?.position) {
    const position = issue.position
    panel.append(button('Show', 'show-track-issue', () => camera({ issueIndex: index, position }), 'diagnostic-repair'))
  }
  if (issues.length > 1) {
    const next = (index + 1) % issues.length
    const position = issues[next]?.position
    panel.append(button('Next', 'next-track-issue', () =>
      camera(position ? { issueIndex: next, position } : { issueIndex: next }), 'diagnostic-repair'))
  }
  return panel
}

type EditorStatusState = Pick<AppSnapshot, 'currentTrack' | 'editor' | 'notice'> & Partial<Pick<AppSnapshot, 'editorUi'>>

function drawingHint({ editor, editorUi, notice }: EditorStatusState, drivableStroke: boolean): string | undefined {
  if (editorUi?.tool !== 'draw' || notice) return
  if (!editor.points.length) return editor.routeKind === 'circuit' ? 'Draw your first turn' : 'Swipe to draw your first stretch of road'
  if (!drivableStroke || editor.history.at(-1)?.points.length !== 0 || circuitWithinSnapRange(editor.points)) return
  return editor.objectives ? 'Tap Play or keep drawing' : 'Drag Drive or draw to the checkered marker'
}

function draftHint(state: EditorStatusState, path: TrackGeometry['path']): string | undefined {
  const stroke = openStrokeHint(state.editor, path)
  const drivable = Boolean(stroke) && path.totalLength >= MINIMUM_EDITOR_SPRINT_LENGTH
  return drawingHint(state, drivable) ?? (stroke && (state.notice ?? (drivable ? brushHint(state) : undefined) ?? stroke))
}

export function createEditorStatus(
  state: EditorStatusState,
  geometry: TrackGeometry,
  camera: EditorFrameActions['camera'],
): HTMLElement {
  if (isSharedTrack(state.currentTrack)) return standardStatus(state)
  if (state.editor.objectives?.kind === 'coin-rush' && !state.editor.points.length) return standardStatus(state)
  const hint = draftHint(state, geometry.path)
  if (hint) {
    const panel = element('div', 'status-pill', hint)
    panel.setAttribute('role', 'status')
    return panel
  }
  const issues = editorIssues(state, geometry.path)
  const action = state.editorUi?.cameraRequest?.action
  if (issues.length) return issueStatus(issues, typeof action === 'object' ? action.issueIndex : 0, state.notice, camera)
  return standardStatus(state)
}

function brushHint({ editorUi, editor }: EditorStatusState): string | undefined {
  if (editorUi?.tool === 'texture') {
    return editorUi.textureBrush?.material === ERASE_TEXTURE ? 'Erase ground paint · Keep scenery' : 'Textures · Paint the ground'
  }
  if (editorUi?.tool !== 'zone' || !supportsSceneryZones(editor.environmentId)) return
  if (editorUi.zoneEditMode) return 'Select a zone · Adjust its density'
  const brush = zoneBrushForEnvironment(editorUi.zoneBrush, editor.environmentId)
  return zoneBrushInfo(editor.environmentId, brush.kind).hint
}

function readyHint(state: EditorStatusState): string {
  const game = state.editor.objectives
  if (!game) return state.editorUi && state.editor.points.length > 1 ? 'Tap Drive or drag it to your start' : 'Track ready'
  if (game.kind === 'time-bomb') return state.editorUi?.arcadeTool ? 'Tap a section · Unused time carries over' : 'Set section times in Times'
  if (game.kind === 'coin-rush') return game.coins.length ? 'Collect as many coins as you can' : 'Place your first coin in Props'
  return game.unplaced ? 'Place a landing target in Props' : 'Aim for the target on your first jump'
}

function standardStatus(
  state: EditorStatusState,
): HTMLElement {
  const status = element(
    'div',
    'status-pill',
    (isSharedTrack(state.currentTrack) ? 'Shared original · read-only' : undefined) ??
      state.notice ?? (state.editorUi?.splitStatus?.draft ? 'Drawing split' : undefined) ??
      brushHint(state) ??
      (state.currentTrack ? readyHint(state) : `${state.editor.points.length} points · ${state.editor.trees.length} trees`),
  )
  status.setAttribute('role', 'status')
  return status
}

export function createEditorTrackActions(
  actions: Pick<EditorFrameActions, 'save' | 'load' | 'race' | 'edit' | 'testDrive'>,
  readOnly: boolean,
  hasRoad: boolean,
  shortcut?: { label: string; playLabel: string; icon: EditorIcon; action: string; open(): void },
): HTMLElement {
  const editorActions = element('div', 'editor-actions')
  const add = (control: HTMLButtonElement, label: string) => {
    control.append(element('span', 'editor-action-label', label))
    editorActions.append(control)
  }
  add(editorIconButton('save', readOnly ? 'save-as-track' : 'save-track',
    readOnly ? 'Save as new track' : 'Save track', actions.save), readOnly ? 'Save As' : 'Save')
  if (!readOnly) add(editorIconButton('clear', 'clear-track', 'Clear track',
    () => actions.edit({ type: 'clear' }), 'icon-button danger'), 'Clear')
  add(editorIconButton('load', 'load-track', 'Load track', actions.load), 'Open')
  if (shortcut) add(editorIconButton(shortcut.icon, shortcut.action, shortcut.label, shortcut.open), shortcut.label)
  else add(editorIconButton('start', 'editor-race', 'Race', actions.race,
    readOnly ? 'icon-button accent' : 'icon-button'), 'Race')
  if (!readOnly) {
    const play = shortcut?.playLabel ?? 'Test drive'
    const drive = editorIconButton('race', 'editor-test-drive', play, () => actions.testDrive(), 'icon-button accent')
    drive.title = shortcut ? play : 'Tap to drive or drag onto the road to choose your start'
    drive.disabled = !hasRoad
    add(drive, shortcut ? 'Play' : 'Drive')
  }
  return editorActions
}

export function createEditorDiagnostics(
  state: Pick<AppSnapshot, 'currentTrack' | 'editor'>,
  actions: Pick<EditorFrameActions, 'edit'>,
  geometry: TrackGeometry,
  memo?: EditorDiagnosticsMemo,
): HTMLElement | undefined {
  if (!state.currentTrack) return undefined
  const diagnostics = memo?.get(state, geometry) ??
    analyzeTrack(editorDiagnosticTrack(state, state.currentTrack), geometry)
  if (diagnostics.length === 0) return undefined

  const panel = element('aside', 'diagnostic-panel')
  panel.setAttribute('aria-label', 'Track diagnostics')
  panel.append(
    element(
      'strong',
      'point-control-title',
      `${diagnostics.length} geometry ${diagnostics.length === 1 ? 'issue' : 'issues'}`,
    ),
  )
  for (const diagnostic of diagnostics.slice(0, 3)) {
    const row = element('div', `diagnostic-row ${diagnostic.severity}`)
    row.append(
      element('span', 'diagnostic-message', diagnostic.message),
      button(
          diagnostic.repair.type === 'remove-road-after-closed-circuit' ? 'Remove extra road' : 'Repair',
        `repair-${diagnostic.id}`,
        () =>
          actions.edit({
            type: 'apply-track-repair',
            repair: diagnostic.repair,
          }),
        'diagnostic-repair',
      ),
    )
    panel.append(row)
  }
  return panel
}
