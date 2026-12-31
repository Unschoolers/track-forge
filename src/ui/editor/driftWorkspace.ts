import { DriftDrawing } from '@/domain/editor/driftDrawing'
import { MIN_DRIFT_POINTS, type Layout } from '@/domain/race/driftLayouts'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction, createMenuChoices } from '@/ui/menu/menuControls'
import { driftRuleFields } from '@/ui/modals/driftCourseSettings'
import { setModalTitle, type ModalFrame } from '@/ui/modals/modalFrame'
import { driftBoard, type DriftTool } from './driftBoard'
import { editorIconButton } from './editorIcons'
import './driftWorkspace.css'

const tips = {
  draw: 'Tap to add points or drag to draw.',
  move: 'Drag a point or tap a line to insert one.',
  erase: 'Tap a point to remove it.',
}
const ZOOM_STEP = 1.5

function tools(drawing: DriftDrawing, board: ReturnType<typeof driftBoard>, hint: HTMLElement, done: HTMLButtonElement) {
  const row = createUiSurface('div', 'drift-tools', 'dense')
  let active: DriftTool = drawing.layout.points.length ? 'move' : 'draw'
  const modes = createMenuChoices<DriftTool>('Tool', [
    { label: 'Draw', value: 'draw' }, { label: 'Move', value: 'move' }, { label: 'Erase', value: 'erase' },
  ], active, select)
  function select(tool: DriftTool) {
    active = tool
    board.select(tool)
    modes.setValue(tool)
    update()
  }
  function edit(action: () => void) {
    action()
    board.refresh()
  }
  const undo = editorIconButton('undo', 'drift-undo', 'Undo', () => edit(() => drawing.undo()))
  const redo = editorIconButton('redo', 'drift-redo', 'Redo', () => edit(() => drawing.redo()))
  const reverse = editorIconButton('reverse', 'drift-reverse', 'Reverse direction', () => edit(() => drawing.reverse()))
  const clear = editorIconButton('clear', 'drift-clear', 'Clear course', () => {
    select('draw')
    edit(() => drawing.clear())
  })
  const fit = editorIconButton('fit', 'drift-fit', 'Fit course', () => zoom(0))
  const smaller = editorIconButton('zoom-out', 'drift-zoom-out', 'Zoom out', () => zoom(1 / ZOOM_STEP))
  const larger = editorIconButton('zoom-in', 'drift-zoom-in', 'Zoom in', () => zoom(ZOOM_STEP))
  function zoom(factor: number) {
    const view = board.zoom(factor)
    smaller.disabled = fit.disabled = view.fit
    larger.disabled = view.maximum
    update()
  }
  smaller.disabled = fit.disabled = true
  const actions = element('div', 'drift-tools-row')
  const tools = element('div', 'drift-tool-picker')
  tools.append(modes.element, clear)
  actions.append(undo, redo, reverse, smaller, larger, fit)
  row.append(tools, actions)
  function update() {
    const count = drawing.layout.points.length
    undo.disabled = !drawing.canUndo
    redo.disabled = !drawing.canRedo
    clear.disabled = !count
    reverse.disabled = count < MIN_DRIFT_POINTS + Number(drawing.layout.routeKind === 'circuit')
    done.disabled = !!drawing.issue
    const tip = active === 'move' && !fit.disabled ? 'Drag a point or pan the lot.' : tips[active]
    hint.textContent = count && drawing.issue ? drawing.issue : tip
  }
  update()
  return { row, update }
}

export function showDriftWorkspace(frame: ModalFrame, surface: CanvasPattern, initial: Layout, apply: (next: Layout) => void) {
  const drawing = new DriftDrawing(initial)
  const map = createUiSurface('div', 'drift-board', 'artwork')
  const canvas = element('canvas')
  canvas.setAttribute('aria-label', 'Draw a Drift course. Orange marks the start.')
  const hint = element('p', 'drift-tool-hint')
  hint.setAttribute('role', 'status')
  const { rules, time, laps, show } = driftRuleFields()
  show(initial)
  const done = createMenuAction('Done', 'drift-drawing-done', () => {
    if (drawing.issue || !time.input.reportValidity() || !laps.input.reportValidity()) return
    apply({ ...drawing.layout, seconds: time.input.valueAsNumber, laps: laps.input.valueAsNumber })
  }, 'primary')
  const board = driftBoard(canvas, surface, drawing, () => controls.update())
  const controls = tools(drawing, board, hint, done)
  map.append(canvas)
  const panel = element('div', 'drift-instruments')
  panel.append(hint, controls.row)
  setModalTitle(frame, initial.routeKind === 'circuit' ? 'Drift circuit' : 'Drift sprint')
  frame.overlay.classList.add('drawing-drift')
  frame.body.replaceChildren(map, panel)
  frame.footer.replaceChildren(rules, done)
}
