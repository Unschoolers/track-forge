import { describe, expect, it } from 'vitest'
import { createEditorState, type EditorState } from '@/domain/editor/editorState'
import { editDriftRoad } from '../fixtures/editDriftRoad'
import { layoutIssue, strokeControls } from '@/domain/editor/driftDrawing'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import {
  circuit, distance, MIN_SPACING, normalizeDriftLayout, sprint, street,
} from '@/domain/race/driftLayouts'
import type { Layout } from '@/domain/race/driftLayouts'
import type { Vector2 } from '@/domain/model'

const first = { x: 200, y: 200 }
const second = { x: 700, y: 200 }
const third = { x: 700, y: 650 }
const fourth = { x: 200, y: 650 }

function blank(layout: Layout = sprint): EditorState {
  return createEditorState([], [], { ratio: 0, reversed: false }, EMPTY_TERRAIN, { routeKind: layout.routeKind })
}

function draw(
  editor: EditorState,
  samples: readonly Vector2[],
  zoom = 1,
): EditorState {
  const startIndex = editor.points.length
  let current = editDriftRoad(editor, { type: 'begin-gesture' })
  for (const point of samples) {
    current = editDriftRoad(current, { type: 'add-point', point: { ...point, surface: 'street' } })
  }
  current = editDriftRoad(current, { type: 'finalize-draw', startIndex, zoom })
  return editDriftRoad(current, { type: 'end-gesture' })
}

function layoutWithPoints(layout: Layout, editor: EditorState): Layout {
  return { ...layout, points: editor.points }
}

function expectUndo(changed: EditorState, original: EditorState) {
  const restored = editDriftRoad(changed, { type: 'undo' })
  expect(restored).toEqual({ ...original, future: [expect.objectContaining({ points: changed.points })] })
  expect(editDriftRoad(restored, { type: 'redo' })).toEqual(changed)
}

describe('Drift drawing', () => {
  it('uses native gestures for taps, spacing and one-step undo/redo', () => {
    const initial = blank()
    const onePoint = draw(initial, [first])
    expect(onePoint.points).toEqual(street([first]))
    expect(layoutIssue(layoutWithPoints(sprint, onePoint))).toBe('Add at least 2 points.')

    const tooClose = strokeControls(
      { routeKind: sprint.routeKind, points: onePoint.points },
      [{ x: first.x + MIN_SPACING, y: first.y }],
      1,
    )
    expect(tooClose).toEqual([])
    expect(draw(onePoint, [{ x: first.x + 5, y: first.y }]).points).toEqual(onePoint.points)

    const finished = draw(onePoint, [second])
    expect(finished.points).toEqual(street([first, second]))
    expect(layoutIssue(layoutWithPoints(sprint, finished))).toBeUndefined()
    expectUndo(finished, onePoint)
  })

  it('finalizes bent strokes with endpoints and control spacing in one transaction', () => {
    const finished = draw(blank(), [first, { x: 400, y: 202 }, second, { x: 701, y: 430 }, third], 2)
    expect(finished.points.length).toBeGreaterThan(3)
    expect(finished.points[0]).toEqual(street([first])[0])
    expect(finished.points.at(-1)).toEqual(street([third])[0])
    expect(finished.points).toContainEqual(street([second])[0])
    expect(finished.points.slice(1).every((point, index) =>
      distance(point, finished.points[index] ?? point) > MIN_SPACING)).toBe(true)
    expect(layoutIssue(layoutWithPoints(sprint, finished))).toBeUndefined()
    expect(finished.history).toHaveLength(1)
    expect(editDriftRoad(finished, { type: 'undo' }).points).toEqual([])
  })

  it('appends from the pregesture anchor without changing existing controls', () => {
    const initial = draw(blank(), [first])
    const appended = draw(initial, [first, second])
    expect(appended.points.slice(0, initial.points.length)).toEqual(initial.points)
    expect(appended.points.at(-1)).toMatchObject(second)
    expectUndo(appended, initial)
  })

  it('snaps a circuit stroke to its start without a duplicate seam', () => {
    const closed = draw(blank(circuit), [first, second, third, fourth, { x: 210, y: 225 }], 0.3)
    expect(closed.points[0]).toMatchObject(first)
    expect(closed.points).toContainEqual(street([fourth])[0])
    expect(closed.points.filter(point => distance(point, first) <= MIN_SPACING)).toHaveLength(1)
    expect(editDriftRoad(closed, { type: 'normalize-loop' })).toEqual(closed)
    expect(normalizeDriftLayout(layoutWithPoints(circuit, closed))).toEqual(layoutWithPoints(circuit, closed))
  })

  it('keeps overlap editable and reports layout problems without blocking edits', () => {
    const samples = Array.from({ length: 31 }, (_, index) => ({ x: 100 + 40 * index, y: index % 2 ? 170 : 420 }))
    const overlapping = draw(blank(), samples, 0.2)
    expect(overlapping.points).toHaveLength(31)
    expect(layoutIssue(layoutWithPoints(sprint, overlapping))).toBe('Leave more space between sections.')
    expect(() => normalizeDriftLayout(layoutWithPoints(sprint, overlapping))).toThrow('Drift sections overlap')
    const erased = editDriftRoad(overlapping, { type: 'erase-point', index: 0 })
    expect(erased.points).toHaveLength(30)
    expect(erased.history).toHaveLength(2)
  })

  it('reports invalid spacing until undo restores the layout and accepts a moved point outside the old lot', () => {
    const initial = draw(blank(), [first, second, third])
    const moved = editDriftRoad(initial, { type: 'move-point', index: 1, point: first })
    expect(moved.points[1]).toMatchObject(first)
    expect(layoutIssue(layoutWithPoints(sprint, moved))).toBe('Keep points farther apart.')
    expectUndo(moved, initial)
    const outside = editDriftRoad(initial, { type: 'move-point', index: 1, point: { x: 500, y: -400 } })
    expect(outside.points[1]).toMatchObject({ x: 500, y: -400 })
    expect(layoutIssue(layoutWithPoints(sprint, outside))).toBeUndefined()
  })

  it('uses native insertion, reversal and clear with shared undo history', () => {
    const route = street([first, second, third, fourth])
    const loop = createEditorState(route, [], { ratio: 0, reversed: false }, EMPTY_TERRAIN, { routeKind: 'circuit' })
    const inserted = editDriftRoad(loop, {
      type: 'insert-point', index: route.length, point: { x: 200, y: 420, surface: 'street' },
    })
    expect(inserted.points.at(-1)).toMatchObject({ x: 200, y: 420 })
    expectUndo(inserted, loop)
    const reversed = editDriftRoad(loop, { type: 'reverse-drift' })
    expect(reversed.points).toEqual(street([first, fourth, third, second]))
    expectUndo(reversed, loop)
    const cleared = editDriftRoad(loop, { type: 'clear' })
    expect(cleared.points).toEqual([])
    expect(cleared.terrain).toBe(loop.terrain)
    expectUndo(cleared, loop)
  })

  it('preserves a two-point sprint and ignores malformed or unrelated commands', () => {
    const twoPoint = draw(blank(), [first, second])
    expect(twoPoint.points).toEqual(street([first, second]))
    const malformed = editDriftRoad(twoPoint, {
      type: 'add-point', point: { x: Number.NaN, y: second.y, surface: 'street' },
    })
    expect(malformed).toBe(twoPoint)
    expect(editDriftRoad(twoPoint, { type: 'set-route-kind', routeKind: 'circuit' })).toBe(twoPoint)
    expect(layoutIssue({ ...sprint, seconds: 0, points: twoPoint.points })).toBe('Set the time limit to 10–300 seconds.')
  })
})
