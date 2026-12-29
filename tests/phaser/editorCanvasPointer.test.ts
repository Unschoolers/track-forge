// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createEditorState, reduceEditor, type EditorCommand } from '@/domain/editor/editorState'
import { routeEditorCanvasPointer } from '@/phaser/input/editorCanvasPointer'
import { EditorInputController } from '@/phaser/input/editorInput'

afterEach(() => vi.unstubAllGlobals())

function roadCanvas(pointerType = 'touch') {
  let editor = createEditorState()
  const dispatch = (command: EditorCommand) => { editor = reduceEditor(editor, command) }
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'draw', surface: () => 'street',
    editor: () => editor, dispatch,
  })
  const canvas = Object.assign(document.createElement('canvas'), {
    setPointerCapture: vi.fn(), hasPointerCapture: () => true,
  })
  const control = document.createElement('button')
  vi.stubGlobal('document', { elementFromPoint: (_x: number, y: number) => y >= 700 ? control : canvas })
  const sample = (event: PointerEvent) => ({ id: event.pointerId, x: event.clientX, y: event.clientY })
  function send(type: string, x: number, y: number, pointerId = 1) {
    const event = new PointerEvent(type, { pointerType, pointerId, clientX: x, clientY: y, button: 0 })
    routeEditorCanvasPointer(canvas, event, { input, sample, canStart: true, canHover: false })
  }
  return { send, editor: () => editor, dispatch }
}

function startStroke(pointerType = 'touch') {
  const canvas = roadCanvas(pointerType)
  canvas.send('pointerdown', 100, 300)
  canvas.send('pointermove', 100, 550)
  canvas.send('pointermove', 260, 650)
  return canvas
}

it.each(['touch', 'mouse'])('keeps the last visible road point when a %s drag ends on a control', pointerType => {
  const { send, editor, dispatch } = startStroke(pointerType)
  send('pointermove', 260, 740)
  send('pointerup', 260, 770)
  send('lostpointercapture', 260, 770)
  const stroke = editor().points
  expect(stroke.at(-1)).toMatchObject({ x: 260, y: 650 })
  expect(editor().gestureStart).toBeNull()
  expect(editor().history).toHaveLength(1)
  dispatch({ type: 'undo' })
  expect(editor().points).toEqual([])
  dispatch({ type: 'redo' })
  expect(editor().points).toEqual(stroke)
})

it('does not turn a swipe straight onto a panel into a road tap', () => {
  const { send, editor } = roadCanvas()
  send('pointerdown', 260, 695)
  send('pointermove', 260, 715)
  send('pointerup', 260, 740)
  expect(editor().points).toEqual([])
  expect(editor().history).toEqual([])
  expect(editor().gestureStart).toBeNull()
})

it('resumes the same road after crossing a control without adding a hidden point', () => {
  const { send, editor } = startStroke()
  send('pointermove', 330, 780)
  send('pointermove', 330, 500)
  send('pointerup', 330, 310)
  expect(editor().points[0]).toMatchObject({ x: 100, y: 300 })
  expect(editor().points.at(-1)).toMatchObject({ x: 330, y: 310 })
  expect(editor().points.every(point => point.y <= 650)).toBe(true)
  expect(editor().history).toHaveLength(1)
})

it.each(['pointercancel', 'lostpointercapture', 'pinch'])('still rolls back a paused road stroke on %s', reason => {
  const { send, editor } = startStroke()
  send('pointermove', 260, 740)
  expect(editor().points.length).toBeGreaterThan(1)
  if (reason === 'pinch') send('pointerdown', 180, 450, 2)
  else send(reason, 260, 740)
  send('pointerup', 260, 740)
  expect(editor().points).toEqual([])
  expect(editor().history).toEqual([])
  expect(editor().gestureStart).toBeNull()
})
