import { describe, expect, it } from 'vitest'
import { layoutIssue } from '@/domain/editor/driftDrawing'
import { applyEditorCommand, copyTrackRoute, createEditorState, type EditorState } from '@/domain/editor/editorState'
import { appendDrawPoint, EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { circuit, distance, sprint, street } from '@/domain/race/driftLayouts'
import type { Layout } from '@/domain/race/driftLayouts'
import { asTrackId, type Vector2 } from '@/domain/model'

const first = { x: 200, y: 200 }
const second = { x: 700, y: 200 }
const third = { x: 700, y: 650 }
const fourth = { x: 200, y: 650 }

function blank(layout: Layout = sprint): EditorState {
  return createEditorState([], [], { ratio: 0, reversed: false }, EMPTY_TERRAIN,
    { routeKind: layout.routeKind, drift: { seconds: layout.seconds, laps: layout.laps } })
}

function apply(editor: EditorState, command: Parameters<typeof applyEditorCommand>[1]): EditorState {
  return applyEditorCommand(editor, command).state
}

function draw(editor: EditorState, samples: readonly Vector2[], zoom = 1): EditorState {
  const startIndex = editor.points.length
  let current = apply(editor, { type: 'begin-gesture' })
  for (const point of samples) {
    const points = appendDrawPoint(current.points, point, 'street', zoom,
      { keepLast: false, includeEndpoint: false })
    const last = points.at(-1)
    if (last && points !== current.points) current = apply(current, points.length === current.points.length
      ? { type: 'move-point', index: points.length - 1, point: last }
      : { type: 'add-point', point: last })
  }
  current = apply(current, { type: 'finalize-draw', startIndex, zoom })
  if (current.routeKind === 'circuit') current = apply(current, { type: 'normalize-loop' })
  return apply(current, { type: 'end-gesture' })
}

function layoutWithPoints(layout: Layout, editor: EditorState): Layout {
  return { ...layout, points: editor.points, ...(editor.drift ?? {}) }
}

function expectUndo(changed: EditorState, original: EditorState) {
  const restored = apply(changed, { type: 'undo' })
  expect(restored).toEqual({ ...original, future: [expect.objectContaining({ points: changed.points })] })
  expect(apply(restored, { type: 'redo' })).toEqual(changed)
}

describe('shared Drift drawing', () => {
  it('uses shared gestures, spacing and one-step undo/redo', () => {
    const initial = blank()
    const onePoint = draw(initial, [first])
    expect(onePoint.points).toEqual(street([first]))
    expect(layoutIssue(layoutWithPoints(sprint, onePoint))).toBe('Add at least 2 points.')

    expect(draw(onePoint, [{ x: first.x + 20, y: first.y }])).toEqual(onePoint)
    const close = draw(onePoint, [{ x: first.x + 60, y: first.y }])
    expect(close.points).toHaveLength(2)
    expectUndo(close, onePoint)
    const finished = draw(onePoint, [second])
    expect(finished.points).toEqual(street([first, second]))
    expect(layoutIssue(layoutWithPoints(sprint, finished))).toBeUndefined()
    expectUndo(finished, onePoint)
  })

  it('preserves endpoints and closely spaced controls through a zoomed bend', () => {
    const zoom = 2
    const finished = draw(blank(), [first, { x: 400, y: 202 }, second, { x: 701, y: 430 }, third], zoom)
    expect(finished.points.length).toBeGreaterThan(3)
    expect(finished.points[0]).toEqual(street([first])[0])
    expect(finished.points.at(-1)).toEqual(street([third])[0])
    expect(finished.points).toContainEqual(street([second])[0])
    expect(finished.points.slice(1).every((point, index) =>
      distance(point, finished.points[index] ?? point) <= EDITOR_LIMITS.maximumControlGapScreenPixels / zoom + 0.001)).toBe(true)
    expect(finished.points.every(point => point.surface === 'street')).toBe(true)
    expect(layoutIssue(layoutWithPoints(sprint, finished))).toBeUndefined()
    expect(finished.history).toHaveLength(1)
    expect(apply(finished, { type: 'undo' }).points).toEqual([])
  })

  it('appends from the pregesture anchor without changing existing controls', () => {
    const initial = draw(blank(), [first])
    const appended = draw(initial, [first, second])
    expect(appended.points.slice(0, initial.points.length)).toEqual(initial.points)
    expect(appended.points.at(-1)).toMatchObject(second)
    expectUndo(appended, initial)
  })

  it('keeps an explicit single circuit seam and validates the resulting layout', () => {
    const closed = draw(blank(circuit), [first, second, third, fourth, { x: first.x + 20, y: first.y + 20 }], 0.3)
    expect(closed.points[0]).toMatchObject(first)
    expect(closed.points.at(-1)).toMatchObject(first)
    expect(closed.points.filter(point => distance(point, first) === 0)).toHaveLength(2)
    expect(layoutIssue({ ...layoutWithPoints(circuit, closed), points: closed.points.slice(0, -1) })).toBeUndefined()
  })

  it('keeps overlap editable and reports layout problems without blocking edits', () => {
    const samples = Array.from({ length: 31 }, (_, index) => ({ x: 100 + 40 * index, y: index % 2 ? 170 : 420 }))
    const overlapping = draw(blank(), samples, 0.2)
    expect(layoutIssue(layoutWithPoints(sprint, overlapping))).toBe('Leave more space between sections.')
    const erased = apply(overlapping, { type: 'erase-point', index: 0 })
    expect(erased.points).toHaveLength(overlapping.points.length - 1)
    expect(erased.history).toHaveLength(2)
  })

  it('carries rules through history, resets sprint laps and reverses geometry', () => {
    const initial = blank(circuit)
    const edited = apply(initial, { type: 'set-drift-rules', seconds: 60, laps: 4 })
    expect(edited.drift).toEqual({ seconds: 60, laps: 4 })
    expect(apply(edited, { type: 'undo' }).drift).toEqual(initial.drift)
    expect(apply(edited, { type: 'set-drift-rules', seconds: 0, laps: 4 })).toBe(edited)
    const regular = createEditorState()
    expect(apply(regular, { type: 'set-drift-rules', seconds: 60, laps: 4 })).toBe(regular)
    const points = street([first, second, third, first])
    const circuitEditor = createEditorState(points, [], undefined, EMPTY_TERRAIN,
      { routeKind: 'circuit', drift: { seconds: 30, laps: 2 } })
    const reversed = apply(circuitEditor, { type: 'reverse-track-direction' })
    expect(reversed.points).toEqual(street([first, third, second, first]))
    const sprint = apply(reversed, { type: 'set-route-kind', routeKind: 'point-to-point' })
    // A sprint ends at the last distinct control. Undo must restore the closing segment.
    expect(sprint.points).toEqual(street([first, third, second]))
    expect(apply(sprint, { type: 'undo' }).points).toEqual(reversed.points)
    expect(sprint.drift?.laps).toBe(1)
    const copied = copyTrackRoute(circuitEditor, {
      id: asTrackId('drift-copy'), name: 'Copy', version: 8, points: circuitEditor.points, trees: [], terrain: EMPTY_TERRAIN,
      lighting: 'day', createdAt: 0, updatedAt: 0, routeKind: 'circuit', drift: { seconds: 30, laps: 2 },
    }, 'point-to-point')
    expect(copied).toMatchObject({ routeKind: 'point-to-point', drift: { seconds: 30, laps: 1 }, points: street([first, second, third]) })
    expect(circuitEditor.points).toEqual(street([first, second, third, first]))
  })

  it('leaves open circuit taps open and closes only when the final tap snaps to the start', () => {
    const initial = blank(circuit)
    const open = draw(initial, [first, second, third])
    expect(open.points.at(-1)).toMatchObject(third)
    expect(open.points.at(-1)).not.toMatchObject(first)

    let closed = apply(initial, { type: 'begin-gesture' })
    for (const [index, point] of [first, second, third, fourth, first].entries()) {
      const startIndex = closed.points.length
      closed = apply(closed, { type: 'add-point', point: street([point])[0] ?? { ...point, surface: 'street' } })
      closed = apply(closed, { type: 'finalize-draw', startIndex, zoom: 1 })
      closed = apply(closed, { type: 'normalize-loop' })
      if (index < 4) closed = apply(closed, { type: 'begin-gesture' })
    }
    closed = apply(closed, { type: 'end-gesture' })
    expect(closed.points.at(-1)).toMatchObject(first)
    expect(closed.points.filter(point => distance(point, first) === 0)).toHaveLength(2)
    const moved = apply(closed, { type: 'move-point', index: closed.points.length - 1, point: { x: first.x + 100, y: first.y } })
    expect(moved.points.at(-1)).toMatchObject({ x: first.x + 100, y: first.y })
    const erased = apply(closed, { type: 'erase-point', index: closed.points.length - 1 })
    expect(erased.points).toHaveLength(closed.points.length - 1)
    expect(erased.points.filter(point => distance(point, first) === 0)).toHaveLength(1)
  })
})
