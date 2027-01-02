import { describe, expect, it } from 'vitest'
import { ROAD_GEOMETRY } from '@/domain/config'
import { applyEditorCommand, createEditorState, type EditorCommand } from '@/domain/editor/editorState'
import type { EditorTool } from '@/domain/editor/editorGeometry'
import type { TrackPoint } from '@/domain/model'
import { recoveryCheckpointIndex } from '@/domain/track/recoveryCheckpoints'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { EditorInputController } from '@/phaser/input/editorInput'
import { createEditorInput } from '../fixtures/visualEditorInput'

function straightStage(recoveryCheckpoints: readonly number[] = []) {
  const points: readonly TrackPoint[] = [0, 250, 500, 750, 1_000, 1_250].map(x => ({ x, y: 0, surface: 'street' }))
  return createEditorState(points, [], undefined, undefined, { routeKind: 'point-to-point', recoveryCheckpoints })
}

function splitEditor(initial = straightStage()) {
  let state = initial
  let tool: EditorTool = 'split'
  const geometry = new TrackGeometryService()
  const dispatch = (command: EditorCommand) => { state = applyEditorCommand(state, command).state }
  const input = createEditorInput({
    tool: () => tool,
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

function drawSplit(input: EditorInputController, backwards = false, releaseSnaps = false) {
  const first = { id: 1, x: 240, y: 0 }
  const second = { id: 1, x: 365, y: 140 }
  const third = { id: 1, x: 610, y: 150 }
  const fourth = { id: 1, x: 750, y: 3 }
  const [start, bend, approach, end] = backwards ? [fourth, third, second, first] : [first, second, third, fourth]
  input.pointerDown(start)
  input.pointerMove(bend)
  input.pointerMove(approach)
  if (!releaseSnaps) input.pointerMove(end)
  input.pointerUp(end)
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

  it('snaps on release and stores the same authored endpoints and interior order from either direction', () => {
    const forward = splitEditor()
    const backward = splitEditor()
    drawSplit(forward.input, false, true)
    drawSplit(backward.input, true, true)
    const [first] = forward.state().splits
    const [second] = backward.state().splits
    expect(first).toBeDefined()
    expect(second?.entry).toEqual(first?.entry)
    expect(second?.exit).toEqual(first?.exit)
    expect(second?.interior.map(point => [Math.round(point.x), Math.round(point.y)]))
      .toEqual(first?.interior.map(point => [Math.round(point.x), Math.round(point.y)]))
  })

  it('relocates bypassed checkpoints after rejoining as part of the same undo and redo', () => {
    const recoveryCheckpoints = [0.32, 0.48, 0.8]
    const { input, state, dispatch } = splitEditor(straightStage(recoveryCheckpoints))
    drawSplit(input, true)
    const edited = state()
    const { path } = new TrackGeometryService().get(edited)
    const split = path.splits?.[0]
    if (!split) throw new Error('Missing compiled split')
    const moved = edited.recoveryCheckpoints.slice(0, -1)
      .map(ratio => path.points[recoveryCheckpointIndex(path, ratio)]?.distance ?? 0)
    const rejoin = path.points[split.exitIndex]?.distance ?? 0
    const retained = path.points[recoveryCheckpointIndex(path, 0.8)]?.distance ?? 0
    expect(edited.recoveryCheckpoints).toHaveLength(3)
    expect(edited.recoveryCheckpoints.at(-1)).toBe(0.8)
    expect((moved[0] ?? 0) - rejoin).toBeGreaterThanOrEqual(ROAD_GEOMETRY.onRoadRadius)
    expect((moved[1] ?? 0) - (moved[0] ?? Infinity)).toBeGreaterThanOrEqual(ROAD_GEOMETRY.onRoadRadius)
    expect(retained - (moved[1] ?? Infinity)).toBeGreaterThanOrEqual(ROAD_GEOMETRY.onRoadRadius)
    expect(input.splitPreview()?.message).toBe('Checkpoints moved after the split.')
    expect(edited.history).toHaveLength(1)
    dispatch({ type: 'undo' })
    expect(state().recoveryCheckpoints).toBe(recoveryCheckpoints)
    expect(state().splits).toEqual([])
    expect(input.splitPreview()).toBeUndefined()
    dispatch({ type: 'redo' })
    expect(state().recoveryCheckpoints).toBe(edited.recoveryCheckpoints)
    expect(state().splits).toBe(edited.splits)
  })

  it('moves a checkpoint past the driving-direction rejoin on a reversed circuit', () => {
    const points: readonly TrackPoint[] = [
      { x: 0, y: 0, surface: 'street', curve: 'corner' },
      { x: 1250, y: 0, surface: 'street', curve: 'corner' },
      { x: 1250, y: 1000, surface: 'street', curve: 'corner' },
      { x: 0, y: 1000, surface: 'street', curve: 'corner' },
      { x: 0, y: 0, surface: 'street', curve: 'corner' },
    ]
    const initial = createEditorState(points, [], { ratio: 0, reversed: true }, undefined, {
      routeKind: 'circuit', recoveryCheckpoints: [0.1],
    })
    const { input, state } = splitEditor(initial)
    drawSplit(input)
    const { path } = new TrackGeometryService().get(state())
    const split = path.splits?.[0]
    const checkpoint = state().recoveryCheckpoints[0]
    if (!split || checkpoint === undefined) throw new Error('Missing split or checkpoint')
    const index = recoveryCheckpointIndex(path, checkpoint)
    expect(index).toBeGreaterThan(0)
    expect(index).toBeLessThan(split.entryIndex)
    expect(input.splitPreview()?.message).toBe('Checkpoint moved after the split.')
  })

  it('keeps the draft and checkpoints if the rejoin is too close to the finish', () => {
    const points: readonly TrackPoint[] = [0, 250, 500, 750, 820].map(x => ({ x, y: 0, surface: 'street' }))
    const initial = createEditorState(points, [], undefined, undefined, {
      routeKind: 'point-to-point', recoveryCheckpoints: [0.5],
    })
    const { input, state, tap } = splitEditor(initial)
    drawSplit(input)
    expect(input.splitPreview()?.message).toMatch(/room for the checkpoints/)
    tap(10, 150)
    expect(input.splitPreview()?.message).toMatch(/room for the checkpoints/)
    expect(input.hasSplitDraft()).toBe(true)
    expect(state()).toBe(initial)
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
