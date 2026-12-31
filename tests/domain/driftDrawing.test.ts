import { describe, expect, it } from 'vitest'
import { DriftDrawing } from '@/domain/editor/driftDrawing'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import { circuit, distance, MIN_SPACING, normalizeDriftLayout, sprint, street } from '@/domain/race/driftLayouts'

const first = { x: 200, y: 200 }
const second = { x: 700, y: 200 }
const third = { x: 700, y: 650 }
const fourth = { x: 200, y: 650 }

function blank(preset = sprint): DriftDrawing {
  return new DriftDrawing({ ...preset, points: [] })
}

describe('Drift drawing', () => {
  it('adds taps beyond the minimum spacing and ignores smaller taps', () => {
    const drawing = blank()
    drawing.draw([first], 1)
    const onePoint = drawing.layout
    expect(drawing.issue).toBe('Add at least 2 points.')

    drawing.draw([{ x: first.x + MIN_SPACING, y: first.y }], 1)
    drawing.draw([{ x: first.x + 2, y: first.y }, { x: first.x + 5, y: first.y }], 1)
    expect(drawing.layout).toBe(onePoint)

    drawing.draw([second], 1)
    expect(drawing.layout.points).toEqual(street([first, second]))
    expect(drawing.issue).toBeUndefined()
    drawing.undo()
    expect(drawing.layout).toBe(onePoint)
    drawing.undo()
    expect(drawing.layout.points).toEqual([])
    expect(drawing.canUndo).toBe(false)
  })

  it('keeps the stroke origin when the release is within the minimum gap', () => {
    const drawing = blank()
    drawing.draw([first, { x: first.x + 40, y: first.y }], 1)
    expect(drawing.layout.points).toEqual(street([first]))
  })

  it('finalizes a bent freehand gesture in one undo step while preserving its endpoints and control spacing', () => {
    const drawing = blank()
    drawing.draw([first, { x: 400, y: 202 }, second, { x: 701, y: 430 }, third], 2)
    const { points } = drawing.layout
    expect(points.length).toBeGreaterThan(3)
    expect(points[0]).toEqual(street([first])[0])
    expect(points.at(-1)).toEqual(street([third])[0])
    expect(points).toContainEqual(street([second])[0])
    expect(points.slice(1).every((point, index) => distance(point, points[index] ?? point) > MIN_SPACING)).toBe(true)
    expect(drawing.issue).toBeUndefined()
    const drawn = drawing.layout

    drawing.undo()
    expect(drawing.layout.points).toEqual([])
    drawing.redo()
    expect(drawing.layout).toBe(drawn)
  })

  it('appends to an existing stroke without moving the existing controls', () => {
    const drawing = blank()
    drawing.draw([first], 1)
    drawing.draw([first, second], 1)
    const original = drawing.layout
    drawing.draw([second, { x: 700, y: 420 }, third], 1)
    expect(drawing.layout.points.slice(0, original.points.length)).toEqual(original.points)
    expect(drawing.layout.points.at(-1)).toMatchObject(third)
    drawing.undo()
    expect(drawing.layout).toBe(original)
  })

  it('snaps a circuit release near the start without duplicating the seam', () => {
    const drawing = blank(circuit)
    drawing.draw([first, second, third, fourth, { x: 210, y: 225 }], 0.3)
    const { points } = drawing.layout
    expect(points[0]).toMatchObject(first)
    expect(points).toContainEqual(street([fourth])[0])
    expect(points.filter(point => distance(point, first) <= MIN_SPACING)).toHaveLength(1)
    expect(normalizeDriftLayout(drawing.layout)).toEqual(drawing.layout)
  })

  it('accepts a long gesture and leaves overlap editable', () => {
    const drawing = blank()
    drawing.draw(Array.from({ length: 31 }, (_, i) => ({ x: 100 + 40 * i, y: i % 2 ? 170 : 420 })), 0.2)
    expect(drawing.layout.points).toHaveLength(31)
    expect(drawing.issue).toBe('Leave more space between sections.')
    expect(() => normalizeDriftLayout(drawing.layout)).toThrow('Drift sections overlap')
    drawing.remove(0)
    expect(drawing.layout.points).toHaveLength(30)
    expect(drawing.canUndo).toBe(true)
  })

  it('reports invalid moved points and restores a valid layout on undo', () => {
    const initial = { ...sprint, points: street([first, second, third]) }
    const drawing = new DriftDrawing(initial)
    expect(drawing.issue).toBeUndefined()

    drawing.move(1, first)
    const moved = drawing.layout
    expect(moved.points[1]).toMatchObject(first)
    expect(drawing.issue).toBe('Keep points inside the lot and farther apart.')
    expect(() => normalizeDriftLayout(moved)).toThrow('Invalid drift point placement')
    expect(initial.points[1]).toMatchObject(second)
    expect(Object.isFrozen(initial.points[1])).toBe(false)

    drawing.undo()
    expect(drawing.layout).toEqual(initial)
    expect(drawing.issue).toBeUndefined()
    expect(drawing.canRedo).toBe(true)
    drawing.redo()
    expect(drawing.layout).toBe(moved)
  })

  it('projects insertions on the circuit seam and stops at the last point of a sprint', () => {
    const points = street([first, second, third, fourth])
    const drawing = new DriftDrawing({ ...circuit, points })
    drawing.insert(3, { x: 215, y: 420 })
    expect(drawing.layout.points).toEqual(street([first, second, third, fourth, { x: 200, y: 420 }]))
    expect(drawing.issue).toBeUndefined()

    const open = new DriftDrawing({ ...sprint, points })
    open.insert(3, { x: 215, y: 420 })
    expect(open.layout.points).toEqual(points)
    expect(open.canUndo).toBe(false)
  })

  it('reverses sprint endpoints and keeps the circuit start in place', () => {
    const route = [first, second, third]
    const open = new DriftDrawing({ ...sprint, points: street(route) })
    const loop = new DriftDrawing({ ...circuit, points: street(route) })
    open.reverse()
    loop.reverse()
    expect(open.layout).toEqual({ ...sprint, points: street([third, second, first]) })
    expect(loop.layout).toEqual({ ...circuit, points: street([first, third, second]) })
    open.undo()
    loop.undo()
    expect(open.layout.points).toEqual(street(route))
    expect(loop.layout.points).toEqual(street(route))
  })

  it('clears drafts reversibly and invalidates redo only for actual edits', () => {
    const drawing = new DriftDrawing({ ...circuit, points: street([first, second, third]) })
    const original = drawing.layout
    drawing.clear()
    expect(drawing.layout).toEqual({ ...original, points: [] })
    expect(drawing.issue).toBe('Add at least 3 points.')
    drawing.undo()
    drawing.move(0, first)
    drawing.draw([], 1)
    expect(drawing.canRedo).toBe(true)
    expect(drawing.layout).toBe(original)

    drawing.remove(2)
    expect(drawing.issue).toBe('Add at least 3 points.')
    expect(drawing.canRedo).toBe(false)
    drawing.undo()
    expect(drawing.layout).toBe(original)
  })

  it('keeps only the most recent gesture snapshots', () => {
    const drawing = new DriftDrawing({ ...sprint, points: street([first]) })
    for (let i = 1; i <= EDITOR_LIMITS.historyLimit + 2; i++) drawing.move(0, { x: first.x + i, y: first.y })
    for (let i = 0; i < EDITOR_LIMITS.historyLimit; i++) drawing.undo()
    expect(drawing.layout.points[0]).toMatchObject({ x: first.x + 2, y: first.y })
    expect(drawing.canUndo).toBe(false)
    expect(drawing.canRedo).toBe(true)
  })
})
