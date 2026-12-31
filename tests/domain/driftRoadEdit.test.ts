import { describe, expect, it } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import { editDriftRoad } from '../fixtures/editDriftRoad'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { MIN_SPACING, street } from '@/domain/race/driftLayouts'
import type { EditorState } from '@/domain/editor/editorState'
import type { Vector2 } from '@/domain/model'

const first = { x: 200, y: 200 }
const second = { x: 700, y: 200 }
const third = { x: 700, y: 650 }
const fourth = { x: 200, y: 650 }

function editor(routeKind: 'circuit' | 'point-to-point', points: readonly Vector2[] = []): EditorState {
  return createEditorState(street(points), [], { ratio: 0, reversed: false }, EMPTY_TERRAIN, { routeKind })
}

function draw(initial: EditorState, samples: readonly Vector2[]): EditorState {
  let current = editDriftRoad(initial, { type: 'begin-gesture' })
  for (const point of samples) {
    current = editDriftRoad(current, { type: 'add-point', point: { ...point, surface: 'street' } })
  }
  current = editDriftRoad(current, { type: 'finalize-draw', startIndex: 0, zoom: 1 })
  return editDriftRoad(current, { type: 'end-gesture' })
}

describe('Drift road editor adapter', () => {
  it('finalizes a two-point sprint as one undoable gesture', () => {
    const initial = editor('point-to-point')
    const drawn = draw(initial, [first, second])
    expect(drawn.points).toEqual(street([first, second]))
    expect(drawn.history).toHaveLength(1)

    const undone = editDriftRoad(drawn, { type: 'undo' })
    expect(undone.points).toEqual([])
    expect(editDriftRoad(undone, { type: 'redo' }).points).toEqual(drawn.points)
  })

  it('keeps the existing anchor and removes the circuit seam duplicate', () => {
    const existing = editor('circuit', [first, second])
    let begun = editDriftRoad(existing, { type: 'begin-gesture' })
    begun = editDriftRoad(begun, { type: 'add-point', point: { ...third, surface: 'street' } })
    begun = editDriftRoad(begun, { type: 'add-point', point: { ...fourth, surface: 'street' } })
    begun = editDriftRoad(begun, { type: 'add-point', point: { x: 210, y: 225, surface: 'street' } })
    const finalized = editDriftRoad(begun, { type: 'finalize-draw', startIndex: 2, zoom: 0.3 })
    const closed = editDriftRoad(finalized, { type: 'normalize-loop' })
    expect(closed.points[0]).toMatchObject(first)
    expect(closed.points[1]).toMatchObject(second)
    expect(closed.points).toContainEqual(street([fourth])[0])
    expect(closed.points.filter(point => Math.hypot(point.x - first.x, point.y - first.y) <= MIN_SPACING)).toHaveLength(1)
    expect(closed.points).toEqual(finalized.points)
    expect(editDriftRoad(closed, { type: 'end-gesture' }).history).toHaveLength(1)
  })

  it('keeps world coordinates from native move, insert and draw commands', () => {
    let current = editor('point-to-point', [first, second, third])
    current = editDriftRoad(current, { type: 'move-point', index: 1, point: { x: -400, y: 1400 } })
    expect(current.points[1]).toMatchObject({ x: -400, y: 1400, surface: 'street' })
    current = editDriftRoad(current, { type: 'insert-point', index: 1, point: { x: 10_000, y: 10_000, surface: 'street' } })
    expect(current.points[1]).toMatchObject({ x: 10_000, y: 10_000, surface: 'street' })
    const drawn = draw(editor('point-to-point'), [{ x: -20, y: 2_000 }, second])
    expect(drawn.points[0]).toMatchObject({ x: -20, y: 2_000, surface: 'street' })
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER])('rejects an unsafe native position (%s)', x => {
    const initial = editor('point-to-point')
    const malformed = editDriftRoad(initial, {
      type: 'add-point', point: { x, y: second.y, surface: 'street' },
    })
    expect(malformed).toBe(initial)
  })

  it('reverses a sprint and keeps the circuit start fixed', () => {
    const sprintEditor = editor('point-to-point', [first, second, third])
    const circuitEditor = editor('circuit', [first, second, third, fourth])
    expect(editDriftRoad(sprintEditor, { type: 'reverse-drift' }).points).toEqual(street([third, second, first]))
    const reversedCircuit = editDriftRoad(circuitEditor, { type: 'reverse-drift' })
    expect(reversedCircuit.points).toEqual(street([first, fourth, third, second]))
    expect(editDriftRoad(reversedCircuit, { type: 'undo' }).points).toEqual(circuitEditor.points)
  })

  it('clears the course and ignores gameplay tools', () => {
    const initial = editor('circuit', [first, second, third])
    const cleared = editDriftRoad(initial, { type: 'clear' })
    expect(cleared.points).toEqual([])
    expect(cleared.terrain).toBe(initial.terrain)
    expect(editDriftRoad(cleared, { type: 'undo' }).points).toEqual(initial.points)
    expect(editDriftRoad(initial, { type: 'set-route-kind', routeKind: 'point-to-point' })).toBe(initial)
    expect(editDriftRoad(initial, { type: 'paint-point', index: 0, surface: 'dirt' })).toBe(initial)
  })

  it('supports erase and cancels an in-progress gesture to its prior road', () => {
    const initial = editor('point-to-point', [first, second, third])
    const erased = editDriftRoad(initial, { type: 'erase-point', index: 1 })
    expect(erased.points).toEqual(street([first, third]))
    const begun = editDriftRoad(erased, { type: 'begin-gesture' })
    const moved = editDriftRoad(begun, { type: 'move-point', index: 0, point: { x: 300, y: 300 } })
    expect(editDriftRoad(moved, { type: 'cancel-gesture' }).points).toEqual(erased.points)
  })

  it('uses shared twofold expansion around the course center and restores it on undo', () => {
    const initial = editor('circuit', [first, second, third, fourth])
    const expanded = editDriftRoad(initial, { type: 'expand', factor: 2 })
    expect(expanded.points).toEqual(street([
      { x: -50, y: -25 }, { x: 950, y: -25 }, { x: 950, y: 875 }, { x: -50, y: 875 },
    ]))
    expect(expanded.history).toHaveLength(1)
    expect(editDriftRoad(expanded, { type: 'undo' }).points).toEqual(initial.points)
  })

  it.each([
    ['sprint beyond the shared length budget', 'point-to-point', [{ x: 0, y: 0 }, { x: 50_001, y: 0 }]],
    ['circuit beyond the budget including its closing edge', 'circuit', [{ x: 0, y: 0 }, { x: 20_000, y: 0 }, { x: 20_000, y: 20_000 }]],
    ['course beyond safe coordinates', 'point-to-point', [{ x: 9_999_300, y: 0 }, { x: 9_999_900, y: 0 }]],
  ] as const)('rejects expansion of a %s', (_label, route, points) => {
    const initial = editor(route, points)
    expect(editDriftRoad(initial, { type: 'expand', factor: 2 })).toBe(initial)
  })
})
