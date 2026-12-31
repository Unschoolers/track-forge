import { describe, expect, it } from 'vitest'
import { applyEditorCommand, createEditorState, type EditorCommand } from '@/domain/editor/editorState'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { street } from '@/domain/race/driftLayouts'
import type { EditorState } from '@/domain/editor/editorState'
import type { Vector2 } from '@/domain/model'

const first = { x: 200, y: 200 }
const second = { x: 700, y: 200 }
const third = { x: 700, y: 650 }
const fourth = { x: 200, y: 650 }

function editor(routeKind: 'circuit' | 'point-to-point', points: readonly Vector2[] = []): EditorState {
  return createEditorState(street(points), [], { ratio: 0, reversed: false }, EMPTY_TERRAIN,
    { routeKind, drift: { seconds: 25, laps: routeKind === 'circuit' ? 2 : 1 } })
}

function apply(editor: EditorState, command: EditorCommand): EditorState {
  return applyEditorCommand(editor, command).state
}

function draw(initial: EditorState, samples: readonly Vector2[]): EditorState {
  let current = apply(initial, { type: 'begin-gesture' })
  for (const point of samples) {
    current = apply(current, { type: 'add-point', point: { ...point, surface: 'street' } })
  }
  current = apply(current, { type: 'finalize-draw', startIndex: 0, zoom: 1 })
  return apply(current, { type: 'end-gesture' })
}

describe('unified Drift editor commands', () => {
  it('shares one undoable gesture and preserves flat street controls', () => {
    const initial = editor('point-to-point')
    const drawn = draw(initial, [first, second])
    expect(drawn.points).toEqual(street([first, second]))
    expect(drawn.history).toHaveLength(1)
    const undone = apply(drawn, { type: 'undo' })
    expect(undone.points).toEqual([])
    expect(apply(undone, { type: 'redo' }).points).toEqual(drawn.points)
  })

  it('keeps previously open circuits open on reverse and preserves a closed seam', () => {
    const open = editor('circuit', [first, second, third])
    expect(apply(open, { type: 'reverse-track-direction' }).points).toEqual(street([third, second, first]))
    const closed = editor('circuit', [first, second, third, fourth, first])
    expect(apply(closed, { type: 'reverse-track-direction' }).points).toEqual(street([first, fourth, third, second, first]))
  })

  it('rejects unsafe Drift positions and non-road commands through the shared allowlist', () => {
    const initial = editor('point-to-point')
    expect(apply(initial, { type: 'add-point', point: { ...second, x: Number.MAX_SAFE_INTEGER, surface: 'street' } })).toBe(initial)
    expect(apply(initial, { type: 'paint-point', index: 0, surface: 'ice' })).toBe(initial)
    expect(apply(initial, { type: 'toggle-recovery-checkpoint', ratio: 0.5 })).toBe(initial)
    expect(apply(initial, { type: 'paint-terrain', cells: [], kind: 'hill' })).toBe(initial)
  })

  it('changes route rules through shared history, keeps authored endpoints and resets sprint laps', () => {
    const open = editor('point-to-point', [first, second, { x: first.x, y: first.y + 50 }])
    const closed = apply(open, { type: 'set-route-kind', routeKind: 'circuit' })
    expect(closed.points).toEqual(street([first, second, { x: first.x, y: first.y + 50 }]))
    expect(closed.drift?.laps).toBe(1)
    const sprint = apply(closed, { type: 'set-route-kind', routeKind: 'point-to-point' })
    expect(sprint.points).toEqual(closed.points)
    expect(sprint.drift?.laps).toBe(1)
    expect(apply(sprint, { type: 'undo' }).routeKind).toBe('circuit')
  })
})
