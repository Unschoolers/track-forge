import { describe, expect, it } from 'vitest'
import { editorToolAvailable } from '@/domain/editor/editorGeometry'
import { applyEditorCommand, createEditorState, reduceEditor } from '@/domain/editor/editorState'
import { DEFAULT_ZONE_BRUSH, ZoneStroke, type ZoneBrush } from '@/domain/editor/zoneBrush'
import { MAX_ZONE_CELLS, ZONE_CELL_SIZE, ZONE_WORLD_LIMIT, type ZoneCell } from '@/domain/track/sceneryZones'

const zone: ZoneCell = { x: 0, y: 0, kind: 'forest', density: 80, seed: 0 }
const brush: ZoneBrush = { ...DEFAULT_ZONE_BRUSH, radius: 16 }
const start = { x: -48, y: -48 }
const finish = { x: 144, y: 144 }

describe('scenery zone strokes', () => {
  it('uses world-aligned cells and sweeps sparse events without filling the diagonal corners', () => {
    const draft = new ZoneStroke(brush, [])
    expect(draft.add(start)).toBeUndefined()
    const dab = draft.preview()
    expect(dab).toEqual([{ ...zone, x: -2, y: -2 }])
    draft.add(finish)
    const expected = Array.from({ length: 7 }, (_, index) => ({ ...zone, x: index - 2, y: index - 2 }))
    expect(draft.preview()).toEqual(expected)
    expect(dab).toEqual([{ ...zone, x: -2, y: -2 }])

    const sampled = new ZoneStroke(brush, [])
    sampled.add(start)
    sampled.add({ x: 16, y: 16 })
    sampled.add(finish)
    expect(sampled.preview()).toEqual(expected)
  })

  it('overwrites only touched cells, erases them without changing untouched cells, and skips identical dabs', () => {
    const other = { ...zone, x: 2, y: 2 }
    const base = [zone, other]
    const unchanged = new ZoneStroke(brush, base)
    unchanged.add({ x: 16, y: 16 })
    expect(unchanged.preview()).toBeUndefined()
    const overpaint = new ZoneStroke({ ...brush, kind: 'rocky', density: 41, seed: 255 }, base)
    overpaint.add({ x: 16, y: 16 })
    const painted = overpaint.preview()
    expect(painted).toEqual([{ ...zone, kind: 'rocky', density: 41, seed: 255 }, other])
    expect(painted?.[1]).toBe(other)
    const erase = new ZoneStroke({ ...brush, kind: 'erase' }, painted ?? [])
    erase.add({ x: 16, y: 16 })
    expect(erase.preview()).toEqual([other])
    expect(base).toEqual([zone, other])
  })

  it('keeps accepted painting and skips only new cells after reaching capacity', () => {
    const full = Array.from({ length: MAX_ZONE_CELLS }, (_, x) => ({ ...zone, x }))
    const paint = new ZoneStroke({ ...brush, kind: 'spectators' }, full)
    paint.add({ x: 16, y: 16 })
    expect(paint.preview()?.[0]?.kind).toBe('spectators')
    expect(paint.add({ x: -16, y: 16 })).toBe('capacity')
    expect(paint.preview()).toHaveLength(MAX_ZONE_CELLS)
    expect(paint.preview()?.[0]?.kind).toBe('spectators')
    expect(paint.add({ x: 16, y: 16 })).toBe('capacity')
    expect(full[0]?.kind).toBe('forest')

    const almostFull = Array.from({ length: MAX_ZONE_CELLS - 1 }, (_, x) => ({ ...zone, x }))
    const clipped = new ZoneStroke({ ...brush, kind: 'spectators' }, almostFull)
    clipped.add({ x: 16, y: 16 })
    expect(clipped.add({ x: -16, y: 16 })).toBeUndefined()
    expect(clipped.add({ x: -48, y: 16 })).toBe('capacity')
    expect(clipped.preview()).toHaveLength(MAX_ZONE_CELLS)
    expect(clipped.preview()?.[0]).toEqual({ ...zone, x: -1, kind: 'spectators' })

    const boundary = new ZoneStroke(brush, [])
    boundary.add({ x: 16, y: 16 })
    expect(boundary.add({ x: ZONE_WORLD_LIMIT, y: 16 })).toBe('bounds')
    expect(boundary.preview()).toBeUndefined()
  })

  it('repaints covered existing cells without scanning a sparse sweep after capacity', () => {
    const full = Array.from({ length: MAX_ZONE_CELLS }, (_, x) => ({ ...zone, x }))
    const paint = new ZoneStroke({ ...brush, kind: 'spectators' }, full)
    paint.add({ x: -16, y: 16 })
    expect(paint.add({ x: (MAX_ZONE_CELLS - 1) * ZONE_CELL_SIZE + 16, y: 16 })).toBe('capacity')
    expect(paint.preview()).toHaveLength(MAX_ZONE_CELLS)
    expect(paint.preview()?.every(cell => cell.kind === 'spectators')).toBe(true)
  })
})

describe('scenery zone editor state', () => {
  it('retains authored cells when changing environments and restores them after clear, undo and redo', () => {
    const initial = createEditorState()
    const painted = reduceEditor(initial, { type: 'set-scenery-zones', zones: [zone] })
    const beforeClear = reduceEditor(painted, { type: 'set-environment', environmentId: 'desert' })
    expect(editorToolAvailable('zone', beforeClear)).toBe(false)
    expect(beforeClear.sceneryZones).toBe(painted.sceneryZones)
    expect(reduceEditor(beforeClear, { type: 'set-environment', environmentId: 'grass' }).sceneryZones).toBe(painted.sceneryZones)
    const cleared = reduceEditor(beforeClear, { type: 'clear' })
    expect(cleared.sceneryZones).toEqual([])
    const restored = reduceEditor(cleared, { type: 'undo' })
    expect(restored.sceneryZones).toBe(painted.sceneryZones)
    expect(reduceEditor(restored, { type: 'redo' }).sceneryZones).toBe(cleared.sceneryZones)
  })

  it('expands the zone grid around the same fractional pivot as the road and undoes it in one step', () => {
    const sceneryZones = [{ ...zone, x: -1 }]
    const initial = stateWithZones(sceneryZones)
    const expanded = reduceEditor(initial, { type: 'expand', factor: 2 })
    expect(expanded.points[0]).toMatchObject({ x: -46, y: -46 })
    expect(expanded.sceneryZones).toEqual([
      { ...zone, x: -3, y: -1 }, { ...zone, x: -2, y: -1 },
      { ...zone, x: -3, y: 0 }, { ...zone, x: -2, y: 0 },
    ])
    const restored = reduceEditor(expanded, { type: 'undo' })
    expect(restored.points).toBe(initial.points)
    expect(restored.sceneryZones).toBe(sceneryZones)
    expect(reduceEditor(restored, { type: 'redo' }).sceneryZones).toBe(expanded.sceneryZones)
  })

  it.each(['capacity', 'bounds'] as const)('rejects a zone expansion past its %s without changing the road or undo history', reason => {
    const sceneryZones = reason === 'capacity'
      ? Array.from({ length: MAX_ZONE_CELLS / 4 + 1 }, (_, x) => ({ ...zone, x }))
      : [{ ...zone, x: ZONE_WORLD_LIMIT / ZONE_CELL_SIZE - 1 }]
    const initial = stateWithZones(sceneryZones)
    const result = applyEditorCommand(initial, { type: 'expand', factor: 2 })
    expect(result.state).toBe(initial)
    expect(result.rejection?.code).toBe(`expand-zone-${reason}`)
  })
})

function stateWithZones(sceneryZones: readonly ZoneCell[]) {
  return createEditorState([
    { x: -10, y: -10, surface: 'street' },
    { x: 62, y: 62, surface: 'street' },
  ], [], undefined, undefined, { sceneryZones })
}
