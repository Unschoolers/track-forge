import { describe, expect, it, vi } from 'vitest'
import {
  applyEditorCommand,
  createEditorState,
  reduceEditor,
} from '@/domain/editor/editorState'
import {
  EMPTY_TERRAIN,
  normalizeTerrain,
  paintTerrain,
} from '@/domain/terrain/terrainField'
import { TERRAIN_LIMITS } from '@/domain/config'
import { MAX_PAINT_CHUNKS, MAX_PAINT_TILE_INDEX, PAINT_GRID } from '@/domain/track/texturePaint'

describe('terrain editor transactions', () => {
  it('accepts terrain as the fourth create-state argument', () => {
    const terrain = paintTerrain(
      EMPTY_TERRAIN,
      [{ column: -1, row: 2 }],
      'water',
    )

    expect(createEditorState([], [], undefined, terrain).terrain).toBe(terrain)
  })

  it('commits a dragged terrain stroke as one undo step', () => {
    let state = reduceEditor(
      createEditorState([], [], undefined, EMPTY_TERRAIN),
      { type: 'begin-gesture' },
    )
    state = reduceEditor(state, {
      type: 'paint-terrain',
      cells: [
        { column: 0, row: 0 },
        { column: 1, row: 0 },
      ],
      kind: 'hill',
    })
    state = reduceEditor(state, { type: 'end-gesture' })

    expect(state.terrain.cells).toHaveLength(2)
    expect(state.history).toHaveLength(1)
    expect(reduceEditor(state, { type: 'undo' }).terrain).toEqual(EMPTY_TERRAIN)
    expect(reduceEditor(state, { type: 'redo' }).terrain.cells).toHaveLength(2)
  })

  it('keeps a terrain no-op as the original editor state', () => {
    const state = createEditorState([], [], undefined, EMPTY_TERRAIN)

    expect(
      reduceEditor(state, {
        type: 'paint-terrain',
        cells: [{ column: 0, row: 0 }],
        kind: 'ground',
      }),
    ).toBe(state)
  })

  it('uses one terrain scan to validate and apply a paint command', () => {
    const terrain = normalizeTerrain({
      cells: Array.from({ length: 5000 }, (_, index) => ({
        column: index % 100,
        row: Math.floor(index / 100),
        kind: 'hill',
      })),
    })
    const state = createEditorState([], [], undefined, terrain)
    const iterator = vi.spyOn(terrain.cells, Symbol.iterator)

    const result = applyEditorCommand(state, {
      type: 'paint-terrain',
      cells: [{ column: 150, row: 50 }],
      kind: 'water',
    })

    expect(result.rejection).toBeNull()
    expect(iterator).toHaveBeenCalledTimes(1)
    expect(result.state.terrain.cells.find((cell) => cell.column === 150 && cell.row === 50)?.kind).toBe('water')
    expect(reduceEditor(result.state, { type: 'undo' }).terrain).toBe(terrain)
  })

  it('clears terrain and restores it through undo', () => {
    const painted = reduceEditor(
      createEditorState([], [], undefined, EMPTY_TERRAIN),
      {
        type: 'paint-terrain',
        cells: [{ column: 3, row: -2 }],
        kind: 'water',
      },
    )
    const cleared = reduceEditor(painted, { type: 'clear' })

    expect(cleared.terrain).toEqual(EMPTY_TERRAIN)
    expect(reduceEditor(cleared, { type: 'undo' }).terrain).toEqual(
      painted.terrain,
    )
  })

  it('expands terrain with the editable world and undoes it atomically', () => {
    const terrain = normalizeTerrain({
      cells: [{ column: 0, row: 0, kind: 'hill' }],
    })
    const state = createEditorState(
      [
        { x: 0, y: 0, surface: 'street' as const },
        { x: 128, y: 0, surface: 'street' as const },
        { x: 128, y: 128, surface: 'street' as const },
        { x: 0, y: 128, surface: 'street' as const },
      ],
      [],
      undefined,
      terrain,
    )
    const expanded = reduceEditor(state, { type: 'expand', factor: 2 })

    expect(expanded.terrain.cells).toEqual([
      { column: -2, row: -2, kind: 'hill' },
      { column: -1, row: -2, kind: 'hill' },
      { column: -2, row: -1, kind: 'hill' },
      { column: -1, row: -1, kind: 'hill' },
    ])
    expect(reduceEditor(expanded, { type: 'undo' }).terrain).toEqual(terrain)
  })

  it('expands paint around the same fractional tile pivot as the road and undoes it together', () => {
    const oneSample = (index: number) => `${'A'.repeat(index)}R`.padEnd(PAINT_GRID ** 2, 'A')
    const texturePaint = [{ x: 0, y: 0, data: oneSample(0) }]
    const state = createEditorState([
      { x: -10, y: -10, surface: 'street' },
      { x: 22, y: 22, surface: 'street' },
    ], [], undefined, EMPTY_TERRAIN, { texturePaint })
    const expanded = reduceEditor(state, { type: 'expand', factor: 2 })
    expect(expanded.points[0]).toMatchObject({ x: -26, y: -26 })
    expect(expanded.texturePaint).toEqual([
      { x: -1, y: -1, data: oneSample(PAINT_GRID ** 2 - 1) },
      { x: 0, y: -1, data: oneSample(PAINT_GRID * (PAINT_GRID - 1)) },
      { x: -1, y: 0, data: oneSample(PAINT_GRID - 1) },
      { x: 0, y: 0, data: oneSample(0) },
    ])
    const restored = reduceEditor(expanded, { type: 'undo' })
    expect(restored.points).toBe(state.points)
    expect(restored.texturePaint).toBe(texturePaint)
    expect(reduceEditor(restored, { type: 'redo' }).texturePaint).toBe(expanded.texturePaint)
  })

  it.each(['capacity', 'bounds'] as const)('rejects a paint expansion past its %s before changing road or history', reason => {
    const data = 'R'.repeat(PAINT_GRID ** 2)
    const texturePaint = reason === 'capacity'
      ? Array.from({ length: MAX_PAINT_CHUNKS / 4 + 1 }, (_, x) => ({ x, y: 0, data }))
      : [{ x: MAX_PAINT_TILE_INDEX, y: 0, data }]
    const state = createEditorState([
      { x: -32, y: 0, surface: 'street' },
      { x: 32, y: 0, surface: 'street' },
    ], [], undefined, EMPTY_TERRAIN, { texturePaint })
    const result = applyEditorCommand(state, { type: 'expand', factor: 2 })
    expect(result.state).toBe(state)
    expect(result.rejection?.code).toBe(`expand-texture-${reason}`)
  })

  it('refuses expansion atomically when transformed terrain exceeds bounds', () => {
    const terrain = normalizeTerrain({
      cells: [{ column: TERRAIN_LIMITS.maximumCoordinate, row: 0, kind: 'hill' }],
    })
    const state = createEditorState(
      [
        { x: -32, y: 0, surface: 'street' as const },
        { x: 32, y: 0, surface: 'street' as const },
      ],
      [],
      undefined,
      terrain,
    )

    const expanded = reduceEditor(state, { type: 'expand', factor: 2 })

    expect(expanded).toBe(state)
    expect(expanded.history).toEqual([])
  })

  it('refuses expansion atomically when rasterization exceeds capacity', () => {
    const terrain = normalizeTerrain({
      cells: Array.from({ length: 71 * 71 }, (_, index) => ({
        column: (index % 71) - 35,
        row: Math.floor(index / 71) - 35,
        kind: 'hill',
      })),
    })
    const state = createEditorState(
      [
        { x: -2_000, y: -2_000, surface: 'street' as const },
        { x: 2_000, y: 2_000, surface: 'street' as const },
      ],
      [],
      undefined,
      terrain,
    )

    const expanded = reduceEditor(state, { type: 'expand', factor: 2 })

    expect(expanded).toBe(state)
    expect(expanded.terrain).toBe(terrain)
    expect(expanded.history).toEqual([])
  })
})
