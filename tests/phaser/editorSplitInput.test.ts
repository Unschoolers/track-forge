import { describe, expect, it } from 'vitest'
import { applyEditorCommand, createEditorState, type EditorCommand } from '@/domain/editor/editorState'
import type { EditorTool } from '@/domain/editor/editorGeometry'
import type { TrackPoint } from '@/domain/model'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { EditorInputController } from '@/phaser/input/editorInput'

function straightStage() {
  const points: readonly TrackPoint[] = [0, 250, 500, 750, 1_000, 1_250].map(x => ({ x, y: 0, surface: 'street' }))
  return createEditorState(points, [], undefined, undefined, { routeKind: 'point-to-point' })
}

function splitEditor(initial = straightStage()) {
  let state = initial
  let tool: EditorTool = 'split'
  const geometry = new TrackGeometryService()
  const dispatch = (command: EditorCommand) => { state = applyEditorCommand(state, command).state }
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, tool: () => tool, surface: () => 'street',
    worldPoint: ({ x, y }) => ({ x, y }), editor: () => state,
    path: () => geometry.get(state).path, dispatch,
  })
  const tap = (x: number, y: number) => {
    const pointer = { id: 1, x, y }
    input.pointerDown(pointer)
    input.pointerUp(pointer)
  }
  return { input, tap, dispatch, state: () => state, original: state, setTool: (next: EditorTool) => { tool = next } }
}

function drawSplit(input: EditorInputController) {
  input.pointerDown({ id: 1, x: 240, y: 0 })
  input.pointerMove({ id: 1, x: 365, y: 140 })
  input.pointerMove({ id: 1, x: 610, y: 150 })
  input.pointerMove({ id: 1, x: 750, y: 3 })
  input.pointerUp({ id: 1, x: 750, y: 3 })
}

describe('editor splitter input', () => {
  it('keeps a missed stroke, cancels only the active stroke on pinch, then snaps as one undo', () => {
    const { input, tap, dispatch, state, original } = splitEditor()
    tap(240, 0)
    expect(input.hasSplitDraft()).toBe(true)
    expect(state()).toBe(original)

    input.pointerDown({ id: 1, x: 240, y: 0 })
    input.pointerMove({ id: 1, x: 355, y: 130 })
    input.pointerUp({ id: 1, x: 490, y: 150 })
    const missed = input.splitPreview()
    expect(missed?.points).toContainEqual(expect.objectContaining({ x: 490, y: 150 }))
    expect(missed?.message).toBeTruthy()
    expect(state()).toBe(original)

    input.pointerDown({ id: 1, x: 490, y: 150 })
    input.pointerMove({ id: 1, x: 620, y: 365 })
    input.pointerDown({ id: 2, x: 515, y: 155 })
    input.pointerUp({ id: 2, x: 515, y: 155 })
    input.pointerUp({ id: 1, x: 620, y: 365 })
    expect(input.splitPreview()).toEqual(missed)

    input.pointerDown({ id: 1, x: 490, y: 150 })
    input.pointerMove({ id: 1, x: 635, y: 155 })
    input.pointerMove({ id: 1, x: 745, y: 5 })
    expect(input.splitPreview()?.target).toMatchObject({ y: 0 })
    input.pointerUp({ id: 1, x: 745, y: 5 })
    expect(input.hasSplitDraft()).toBe(false)
    expect(state().splits).toHaveLength(1)
    expect(state().splits[0]?.interior).toContainEqual(expect.objectContaining({ x: 490, y: 150 }))
    expect(state().history).toHaveLength(1)
    expect(state().points.map(({ x, y }) => ({ x, y }))).toEqual(original.points.map(({ x, y }) => ({ x, y })))

    dispatch({ type: 'undo' })
    expect(state().points).toBe(original.points)
    expect(state().splits).toEqual([])
    dispatch({ type: 'redo' })
    expect(state().splits).toHaveLength(1)

    tap(240, 0)
    expect(input.splitPreview()?.selectedId).toBe(state().splits[0]?.id)
    input.removeSplit()
    expect(state().splits).toEqual([])
    dispatch({ type: 'undo' })
    expect(state().splits[0]?.interior).toContainEqual(expect.objectContaining({ x: 490, y: 150 }))
  })

  it('discards an unfinished pair without touching geometry or history', () => {
    const { input, tap, state, original } = splitEditor()
    tap(240, 0)
    input.cancelSplit()
    expect(input.splitPreview()).toBeUndefined()
    expect(state()).toBe(original)
  })

  it('starts a draft from the initial contact of a drag', () => {
    const { input, state } = splitEditor()
    drawSplit(input)
    expect(state().splits).toHaveLength(1)
    expect(state().history).toHaveLength(1)
  })

  it('moves an alternate control with Select and restores its exact position on undo', () => {
    const { input, state, setTool, dispatch } = splitEditor()
    drawSplit(input)
    const before = state()
    setTool('select')

    input.pointerDown({ id: 1, x: 365, y: 140 })
    input.pointerMove({ id: 1, x: 370, y: 162 })
    expect(input.splitPreview()?.points).toContainEqual({ x: 370, y: 162 })
    expect(state().splits).toBe(before.splits)
    input.pointerUp({ id: 1, x: 370, y: 162 })
    expect(state().splits[0]?.interior).toContainEqual(expect.objectContaining({ x: 370, y: 162 }))
    expect(state().points).toBe(before.points)
    expect(state().history).toHaveLength(2)

    dispatch({ type: 'undo' })
    expect(state().splits).toBe(before.splits)
  })

  it('snaps a moved departure to the main road while retaining the matching branch and return', () => {
    const { input, state, setTool, dispatch } = splitEditor()
    drawSplit(input)
    const before = state()
    const handle = input.splitHandles()[0]
    if (!handle) throw new Error('Missing departure handle')
    setTool('select')

    input.pointerDown({ ...handle.entry, id: 1 })
    input.pointerMove({ id: 1, x: 302, y: 9 })
    expect(input.splitPreview()?.target).toMatchObject({ y: 0 })
    expect(state().splits).toBe(before.splits)
    input.pointerUp({ id: 1, x: 302, y: 9 })
    expect(state().splits[0]?.entry).not.toEqual(before.splits[0]?.entry)
    expect(state().splits[0]?.interior).toBe(before.splits[0]?.interior)
    expect(state().splits[0]?.exit).toBe(before.splits[0]?.exit)
    expect(state().points).toBe(before.points)

    dispatch({ type: 'undo' })
    expect(state().splits).toBe(before.splits)
  })

  it('waits for a clear return between parallel roads and keeps the selected approach as the finger moves', () => {
    const first: readonly TrackPoint[] = [0, 300, 600, 900, 1200].map(x => ({ x, y: 0, surface: 'street' }))
    const second: readonly TrackPoint[] = [1200, 900, 600, 300, 0].map(x => ({ x, y: 80, surface: 'street' }))
    const initial = createEditorState([...first, ...second], [], undefined, undefined, { routeKind: 'point-to-point' })
    const { input, state } = splitEditor(initial)
    input.pointerDown({ id: 1, x: 240, y: 0 })
    input.pointerMove({ id: 1, x: 365, y: -140 })
    input.pointerMove({ id: 1, x: 750, y: 40 })
    expect(input.splitPreview()?.target).toBeUndefined()
    expect(input.splitPreview()?.message).toMatch(/one stretch/)
    input.pointerMove({ id: 1, x: 750, y: 1 })
    expect(input.splitPreview()?.target).toMatchObject({ y: 0 })
    input.pointerMove({ id: 1, x: 750, y: 42 })
    expect(input.splitPreview()?.target).toMatchObject({ y: 0 })
    input.pointerMove({ id: 1, x: 750, y: 56 })
    expect(input.splitPreview()?.target).toMatchObject({ y: 80 })
    input.pointerCancel(1)
    expect(state()).toBe(initial)
  })
})
