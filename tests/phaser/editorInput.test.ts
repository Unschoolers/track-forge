import { describe, expect, it, vi } from 'vitest'
import { naturalSceneryTransform } from '@/application/editor/naturalSceneryTransform'
import {
  EditorInputController,
  type EditorCamera,
} from '@/phaser/input/editorInput'
import { applyEditorCommand, createEditorState, reduceEditor } from '@/domain/editor/editorState'
import {
  planTerrainPaint,
  type TerrainCellCoordinate,
} from '@/domain/terrain/terrainField'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { normalizeTerrain } from '@/domain/terrain/terrainField'
import { TERRAIN_LIMITS } from '@/domain/config'
import { buildTerrainPreviewRegions } from '@/phaser/rendering/terrainPreview'
import type { RouteKind, TrackPoint } from '@/domain/model'
import type { RoadDecorationBrush } from '@/domain/track/roadDecoration'
import { editorDecorationPalette } from '@/presentation/environments/zones'
import type { SceneryVariant } from '@/domain/track/sceneryTransform'
import { requireFixture } from '../fixtures/requireFixture'

function decorationEditor(points: readonly TrackPoint[], routeKind: RouteKind = 'point-to-point') {
  let editor = createEditorState(points, [], undefined, undefined, { routeKind })
  let brush: RoadDecorationBrush | undefined
  const geometry = new TrackGeometryService()
  const path = () => geometry.get(editor).path
  const dispatch = (command: Parameters<typeof reduceEditor>[1]) => { editor = reduceEditor(editor, command) }
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'decorate', surface: () => 'street',
    decoration: () => brush ?? 'crosswalk', editor: () => editor, path, dispatch,
  })
  return { input, editor: () => editor, path, dispatch, setBrush: (choice: RoadDecorationBrush) => { brush = choice } }
}

const straightDecorationRoad = [0, 100, 200, 300, 400].map(x => ({ x, y: 0, surface: 'ice' as const }))

describe('road decoration brush', () => {
  it('paints every road section touched by a sparse drag and supports one undo and redo', () => {
    const { input, editor, dispatch, setBrush } = decorationEditor(straightDecorationRoad)
    setBrush('arrows')
    input.pointerDown({ id: 1, x: 40, y: 0 })
    input.pointerMove({ id: 1, x: 255, y: 0 })
    input.pointerUp({ id: 1, x: 385, y: 0 })

    expect(editor().points.map(point => point.decoration)).toEqual(['arrows', 'arrows', 'arrows', 'arrows', undefined])
    expect(editor().history).toHaveLength(1)
    dispatch({ type: 'undo' })
    expect(editor().points).toEqual(straightDecorationRoad)
    dispatch({ type: 'redo' })
    expect(editor().points.map(point => point.decoration)).toEqual(['arrows', 'arrows', 'arrows', 'arrows', undefined])

    setBrush('erase')
    const tap = { id: 1, x: 150, y: 10 }
    input.pointerDown(tap)
    input.pointerUp(tap)
    expect(editor().points.map(point => point.decoration)).toEqual(['arrows', undefined, 'arrows', 'arrows', undefined])
  })

  it('ignores off-road taps, including past the flat ends of a point-to-point road', () => {
    const { input, editor } = decorationEditor(straightDecorationRoad)
    for (const tap of [{ id: 1, x: 200, y: 45 }, { id: 2, x: 401, y: 0 }, { id: 3, x: -1, y: 0 }]) {
      input.pointerDown(tap)
      input.pointerUp(tap)
    }
    expect(editor().history).toHaveLength(0)

    const finish = { id: 4, x: 400, y: 0 }
    input.pointerDown(finish)
    input.pointerUp(finish)
    expect(editor().points.map(point => point.decoration)).toEqual([undefined, undefined, undefined, 'crosswalk', undefined])
  })

  it('stamps the first permitted brush when the saved selection is unavailable', () => {
    let editor = createEditorState(straightDecorationRoad, [], undefined, undefined, { environmentId: 'kids-room' })
    const geometry = new TrackGeometryService()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'decorate', surface: () => 'street',
      decoration: () => editorDecorationPalette(editor, 'bus-stop').brush,
      editor: () => editor, path: () => geometry.get(editor).path,
      dispatch: command => { editor = reduceEditor(editor, command) },
    })
    const tap = { id: 1, x: 150, y: 0 }
    input.pointerDown(tap)
    input.pointerUp(tap)
    expect(editor.points.map(point => point.decoration)).toEqual([undefined, 'crosswalk', undefined, undefined, undefined])
  })

  it('hits the curved road and maps the closing span to its outgoing control', () => {
    const controls = [[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]].map(([x = 0, y = 0]) => ({ x, y, surface: 'street' as const }))
    const { input, editor, path } = decorationEditor(controls, 'circuit')
    const curve = requireFixture(path().points.find(point => point.segment === 0 && point.y < -45))
    const closing = requireFixture(path().points.find(point => point.segment === 3 && point.x < -45))
    for (const tap of [{ id: 1, x: curve.x, y: curve.y }, { id: 2, x: closing.x, y: closing.y }]) {
      input.pointerDown(tap)
      input.pointerUp(tap)
    }
    expect(editor().points.map(point => point.decoration)).toEqual(['crosswalk', undefined, undefined, 'crosswalk', undefined])
  })

  it('rolls back a pinch or pointer cancellation and preserves the redo stack', () => {
    const { input, editor, dispatch } = decorationEditor(straightDecorationRoad)
    dispatch({ type: 'paint-section-decoration', indices: [3], decoration: 'curbs' })
    dispatch({ type: 'undo' })

    input.pointerDown({ id: 1, x: 30, y: 0 })
    input.pointerMove({ id: 1, x: 180, y: 0 })
    input.pointerDown({ id: 2, x: 30, y: 20 })
    input.pointerUp({ id: 2, x: 30, y: 20 })
    input.pointerMove({ id: 1, x: 270, y: 0 })
    input.pointerUp({ id: 1, x: 270, y: 0 })
    input.pointerDown({ id: 3, x: 130, y: 0 })
    input.pointerCancel(3)

    expect(editor().points).toEqual(straightDecorationRoad)
    expect(editor().history).toHaveLength(0)
    dispatch({ type: 'redo' })
    expect(editor().points[3]?.decoration).toBe('curbs')
  })
})

describe('EditorInputController', () => {
  it('previews and commits a level-two terrain stroke as one gesture', () => {
    let editor = createEditorState()
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill2', radius: 48 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    const preview = input.terrainImpactPreview()
    expect(preview && buildTerrainPreviewRegions(preview)[0]?.terrain.cells.find(cell => cell.column === 0 && cell.row === 0)).toMatchObject({
      column: 0,
      row: 0,
      kind: 'hill',
      level: 2,
    })
    input.pointerMove({ id: 1, x: 16, y: 16 })
    input.pointerUp({ id: 1, x: 16, y: 16 })

    expect(dispatch.mock.calls.map(([command]) => command.type)).toEqual([
      'begin-gesture',
      'paint-terrain',
      'end-gesture',
    ])
    expect(editor.terrain.cells.find(cell => cell.column === 0 && cell.row === 0))
      .toMatchObject({ kind: 'hill', level: 2 })
    expect(reduceEditor(editor, { type: 'undo' }).terrain).toEqual(EMPTY_TERRAIN)
  })

  it('treats painting level two over an existing level-one hill as a real edit', () => {
    const levelOne = normalizeTerrain({
      cells: [{ column: 0, row: 0, kind: 'hill' }],
    })
    let editor = createEditorState([], [], undefined, levelOne)
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill2', radius: 48 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    expect(input.terrainImpactPreview()?.dirtyCells).toContainEqual({ column: 0, row: 0 })
    const preview = input.terrainImpactPreview()
    expect(preview && buildTerrainPreviewRegions(preview).flatMap(({ terrain }) => terrain.cells)).toContainEqual({
      column: 0,
      row: 0,
      kind: 'hill',
      level: 2,
    })
    input.pointerUp({ id: 1, x: 16, y: 16 })

    expect(editor.terrain.cells).toContainEqual({
      column: 0,
      row: 0,
      kind: 'hill',
      level: 2,
    })
    expect(reduceEditor(editor, { type: 'undo' }).terrain).toEqual(levelOne)
  })

  it('adds just one point on a road tap, not on drag or off-road tap; undo restores the road', () => {
    const points = [
      { x: 0, y: 0, surface: 'dirt' as const },
      { x: 200, y: 0, surface: 'street' as const },
      { x: 200, y: 200, surface: 'street' as const },
    ]
    let editor = createEditorState(points, [], undefined, undefined, { routeKind: 'point-to-point' })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'insert', surface: () => 'street',
      editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) },
    })
    input.pointerDown({ id: 1, x: 70, y: 12 })
    input.pointerMove({ id: 1, x: 110, y: 12 })
    input.pointerUp({ id: 1, x: 110, y: 12 })
    expect(editor.points).toHaveLength(4)
    expect(editor.points[1]).toMatchObject({ x: 70, y: 0, surface: 'dirt' })
    expect(editor.history).toHaveLength(1)
    input.pointerDown({ id: 2, x: 70, y: 120 })
    input.pointerUp({ id: 2, x: 70, y: 120 })
    expect(editor.points).toHaveLength(4)
    editor = reduceEditor(editor, { type: 'undo' })
    expect(editor.points).toEqual(points)
  })

  it('cancels a pending insertion when a second finger starts navigation', () => {
    const points = [
      { x: 0, y: 0, surface: 'street' as const },
      { x: 200, y: 0, surface: 'street' as const },
    ]
    let editor = createEditorState(points, [], undefined, undefined, { routeKind: 'point-to-point' })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'insert', surface: () => 'street',
      editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) },
    })
    input.pointerDown({ id: 1, x: 80, y: 0 })
    expect(editor.points).toHaveLength(3)
    input.pointerDown({ id: 2, x: 140, y: 0 })
    input.pointerUp({ id: 1, x: 80, y: 0 })
    input.pointerUp({ id: 2, x: 140, y: 0 })
    expect(editor.points).toEqual(points)
    expect(editor.history).toHaveLength(0)
  })

  it('places and removes a Checkpoint on the road with a tap', () => {
    const points = [{ x: 0, y: 0, surface: 'street' as const }, { x: 1_200, y: 0, surface: 'street' as const }]
    let editor = createEditorState(points, [], undefined, undefined, { routeKind: 'point-to-point' })
    const geometry = new TrackGeometryService()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'checkpoint', surface: () => 'street',
      editor: () => editor, path: () => geometry.get(editor).path,
      dispatch: command => { editor = reduceEditor(editor, command) },
    })
    const tap = { id: 1, x: 300, y: 0 }
    input.pointerDown(tap)
    input.pointerUp(tap)
    expect(editor.recoveryCheckpoints).toEqual([0.25])
    input.pointerDown(tap)
    input.pointerUp(tap)
    expect(editor.recoveryCheckpoints).toEqual([])
    expect(reduceEditor(editor, { type: 'undo' }).recoveryCheckpoints).toEqual([0.25])
  })

  it('inspects the dragged item and dismisses on empty ground without placing the hidden brush', () => {
    const editor = createEditorState([], [{ x: 100, y: 100 }])
    const onScenerySelected = vi.fn()
    const dispatch = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street',
      sceneryChoice: () => 'grass-log', inspectingScenery: () => true,
      editor: () => editor, dispatch, onScenerySelected,
    })
    input.pointerDown({ id: 1, x: 100, y: 100 })
    input.pointerUp({ id: 1, x: 130, y: 120 })
    expect(onScenerySelected).toHaveBeenCalledWith({ type: 'tree', index: 0 })
    expect(dispatch).toHaveBeenCalledWith({ type: 'move-tree', index: 0, position: { x: 130, y: 120 } })
    dispatch.mockClear()
    input.pointerDown({ id: 2, x: 400, y: 100 })
    input.pointerUp({ id: 2, x: 400, y: 100 })
    expect(onScenerySelected).toHaveBeenLastCalledWith(null)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('previews and commits a scenery drag at the final pointer position with its grab offset', () => {
    const original = { kind: 'desert-cactus', x: 100, y: 100, variant: 1 } as const
    let editor = createEditorState([], [], undefined, undefined, { environmentId: 'desert', scenery: [original] })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street',
      sceneryChoice: () => 'desert-cactus', sceneryVariant: () => 3,
      editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) },
    })
    input.pointerDown({ id: 1, x: 105, y: 103 })
    input.pointerMove({ id: 1, x: 135, y: 133 })
    expect(input.sceneryPreview()).toEqual({ type: 'prop', index: 0, position: { x: 130, y: 130 } })
    input.pointerUp({ id: 1, x: 155, y: 153 })
    expect(editor.scenery).toEqual([{ ...original, x: 150, y: 150 }])
    expect(editor.history).toHaveLength(1)
    expect(reduceEditor(editor, { type: 'undo' }).scenery[0]).toEqual(original)
  })

  it('selects a scaled tree by its enlarged visible canopy without placing another tree', () => {
    let editor = createEditorState([], [{ x: 100, y: 100, scale: 1.5, rotation: 90 }])
    const onScenerySelected = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street',
      sceneryChoice: () => 'tree', editor: () => editor,
      dispatch: command => { editor = reduceEditor(editor, command) }, onScenerySelected,
    })
    input.pointerDown({ id: 1, x: 180, y: 100 })
    expect(onScenerySelected).not.toHaveBeenCalled()
    input.pointerUp({ id: 1, x: 180, y: 100 })
    expect(onScenerySelected).toHaveBeenCalledWith({ type: 'tree', index: 0 })
    expect(editor.trees).toHaveLength(1)
    expect(editor.history).toHaveLength(0)
  })

  it.each([
    ['desert', 'desert-cactus', 145, 145],
    ['cityscape', 'city-trash-bin', 150, 100],
  ] as const)('uses the scaled %s footprint at a 45 degree authored rotation', (environmentId, kind, x, y) => {
    const editor = createEditorState([], [], undefined, undefined, {
      environmentId, scenery: [{ kind, x: 100, y: 100, scale: 1.5, rotation: 45 }],
    })
    const onScenerySelected = vi.fn()
    const dispatch = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street',
      sceneryChoice: () => kind, editor: () => editor, dispatch, onScenerySelected,
    })
    // Only the upright cactus keeps its corner. Only the rotated bin reaches its tip.
    const tap = { id: 1, x, y }
    input.pointerDown(tap)
    input.pointerUp(tap)
    expect(onScenerySelected).toHaveBeenCalledWith({ type: 'prop', index: 0 })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('cancels a scenery move on pinch', () => {
    let editor = createEditorState([], [], undefined, undefined, { environmentId: 'desert', scenery: [{ kind: 'desert-cactus', x: 100, y: 100 }] })
    const input = new EditorInputController({ camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street', sceneryChoice: () => 'desert-cactus', editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) } })
    input.pointerDown({ id: 1, x: 100, y: 100 })
    input.pointerMove({ id: 1, x: 140, y: 140 })
    input.pointerDown({ id: 2, x: 160, y: 140 })
    expect(input.sceneryPreview()).toBeNull()
    expect(editor.scenery[0]).toEqual({ kind: 'desert-cactus', x: 100, y: 100 })
    expect(editor.history).toHaveLength(0)
  })

  it('moves trees and cancels invalid drops without adding history', () => {
    const terrain = normalizeTerrain({ cells: [{ column: 4, row: 4, kind: 'water' }] })
    let editor = createEditorState([], [{ x: 50, y: 50 }], undefined, terrain)
    const input = new EditorInputController({ camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street', sceneryChoice: () => 'tree', editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) } })
    input.pointerDown({ id: 1, x: 50, y: 50 })
    input.pointerMove({ id: 1, x: 80, y: 80 })
    expect(input.sceneryPreview()).toEqual({ type: 'tree', index: 0, position: { x: 80, y: 80 } })
    input.pointerMove({ id: 1, x: 100, y: 110 })
    expect(input.sceneryPreview()).toEqual({ type: 'tree', index: 0, position: { x: 100, y: 110 } })
    input.pointerUp({ id: 1, x: 144, y: 144 })
    expect(editor.trees).toEqual([{ x: 50, y: 50 }])
    expect(editor.history).toHaveLength(0)
    input.pointerDown({ id: 2, x: 50, y: 50 })
    input.pointerMove({ id: 2, x: 80, y: 80 })
    input.pointerMove({ id: 2, x: 100, y: 110 })
    input.pointerCancel(2)
    expect(editor.trees).toEqual([{ x: 50, y: 50 }])
    expect(editor.history).toHaveLength(0)
    input.pointerDown({ id: 3, x: 50, y: 50 })
    input.pointerMove({ id: 3, x: 80, y: 80 })
    input.pointerMove({ id: 3, x: 85, y: 85 })
    input.pointerUp({ id: 3, x: 90, y: 90 })
    expect(editor.trees).toEqual([{ x: 90, y: 90 }])
    expect(editor.history).toHaveLength(1)
    expect(reduceEditor(editor, { type: 'undo' }).trees).toEqual([{ x: 50, y: 50 }])
  })

  it('erases only visible scenery and places on empty ground', () => {
    let choice: 'erase-scenery' | 'desert-cactus' = 'erase-scenery'
    let editor = createEditorState([], [], undefined, undefined, { environmentId: 'desert', scenery: [{ kind: 'city-house', x: 100, y: 100 }, { kind: 'desert-cactus', x: 200, y: 200 }] })
    const input = new EditorInputController({ camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street', sceneryChoice: () => choice, editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) } })
    input.pointerDown({ id: 1, x: 100, y: 100 }); input.pointerUp({ id: 1, x: 100, y: 100 })
    expect(editor.scenery).toHaveLength(2)
    input.pointerDown({ id: 2, x: 200, y: 200 }); input.pointerUp({ id: 2, x: 200, y: 200 })
    expect(editor.scenery).toEqual([{ kind: 'city-house', x: 100, y: 100 }])
    choice = 'desert-cactus'
    input.pointerDown({ id: 3, x: 300, y: 300 }); input.pointerUp({ id: 3, x: 300, y: 300 })
    expect(editor.scenery[1]).toEqual({ kind: 'desert-cactus', x: 300, y: 300, ...naturalSceneryTransform('desert-cactus', { x: 300, y: 300 }) })
  })

  it('places pinned tree and prop appearances and discards taps held across a brush change', () => {
    let editor = createEditorState([], [], undefined, undefined, { environmentId: 'desert' })
    let choice: 'tree' | 'desert-cactus' = 'tree'
    let variant: SceneryVariant = 2
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street',
      sceneryChoice: () => choice, sceneryVariant: () => variant,
      editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) },
    })
    const stale = { id: 1, x: 100, y: 100 }
    input.pointerDown(stale)
    variant = 3
    input.pointerUp(stale)
    expect(editor.trees).toEqual([])

    input.pointerDown(stale)
    input.pointerUp(stale)
    expect(editor.trees).toEqual([{ x: 100, y: 100, variant: 3 }])

    choice = 'desert-cactus'
    variant = 4
    const prop = { id: 2, x: 300, y: 300 }
    input.pointerDown(prop)
    input.pointerUp(prop)
    expect(editor.scenery).toEqual([{ kind: 'desert-cactus', x: 300, y: 300, variant: 4 }])
  })

  it('discards a move when its source changes during the gesture', () => {
    let editor = createEditorState([], [], undefined, undefined, { environmentId: 'desert', scenery: [{ kind: 'desert-cactus', x: 100, y: 100 }] })
    const input = new EditorInputController({ camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'tree', surface: () => 'street', sceneryChoice: () => 'desert-cactus', editor: () => editor, dispatch: command => { editor = reduceEditor(editor, command) } })
    input.pointerDown({ id: 1, x: 100, y: 100 })
    input.pointerMove({ id: 1, x: 140, y: 140 })
    editor = { ...editor, scenery: [{ kind: 'desert-cactus', x: 200, y: 200 }], gestureStart: null }
    input.pointerUp({ id: 1, x: 150, y: 150 })
    expect(editor.scenery[0]).toEqual({ kind: 'desert-cactus', x: 200, y: 200 })
  })
  it('translates draw gestures into world-space editor commands', () => {
    const dispatch = vi.fn()
    const camera: EditorCamera = { x: 10, y: 20, zoom: 2 }
    const input = new EditorInputController({
      camera,
      tool: () => 'draw',
      surface: () => 'dirt',
      editor: () => createEditorState(),
      dispatch,
    })

    input.pointerDown({ id: 1, x: 30, y: 50 })
    input.pointerMove({ id: 1, x: 50, y: 70 })
    input.pointerUp({ id: 1, x: 50, y: 70 })

    expect(dispatch).toHaveBeenNthCalledWith(1, {
      type: 'begin-gesture',
    })
    expect(dispatch).toHaveBeenNthCalledWith(2, {
      type: 'add-point',
      point: { x: 25, y: 45, surface: 'dirt' },
    })
    expect(dispatch).toHaveBeenNthCalledWith(3, {
      type: 'add-point',
      point: { x: 35, y: 55, surface: 'dirt' },
    })
    expect(dispatch).toHaveBeenNthCalledWith(4, {
      type: 'finalize-draw',
      startIndex: 0,
      zoom: 2,
    })
    expect(dispatch).toHaveBeenNthCalledWith(5, {
      type: 'normalize-loop',
    })
    expect(dispatch).toHaveBeenNthCalledWith(6, {
      type: 'end-gesture',
    })
  })

  it('uses a fast lift to finish the first swipe and preserves its endpoint through a second swipe', () => {
    const draft = drawingEditor()
    draft.input.pointerDown({ id: 1, x: 0, y: 0 })
    draft.input.pointerUp({ id: 1, x: 300, y: 0 })
    const firstStroke = draft.editor()
    expect(firstStroke.points.at(-1)).toMatchObject({ x: 300, y: 0 })
    expect(draft.path().closed).toBe(false)

    draft.input.pointerDown({ id: 2, x: 300, y: 0 })
    draft.input.pointerMove({ id: 2, x: 425, y: 0 })
    draft.input.pointerMove({ id: 2, x: 480, y: 130 })
    draft.input.pointerMove({ id: 2, x: 365, y: 245 })
    draft.input.pointerMove({ id: 2, x: 155, y: 225 })
    draft.input.pointerMove({ id: 2, x: 0, y: 135 })
    draft.input.pointerUp({ id: 2, x: 0, y: 0 })

    const finished = draft.editor()
    expect(finished.points.slice(0, firstStroke.points.length)).toEqual(firstStroke.points)
    expect(finished.points.at(-1)).toMatchObject({ x: 0, y: 0 })
    expect(draft.path().closed).toBe(true)
    expect(finished.history).toHaveLength(2)
    draft.dispatch({ type: 'undo' })
    expect(draft.editor().points).toEqual(firstStroke.points)
    expect(draft.path().closed).toBe(false)
    draft.dispatch({ type: 'redo' })
    expect(draft.editor().points).toEqual(finished.points)
    expect(draft.path().closed).toBe(true)
  })

  it('uses an in-range release to snap even when it falls inside the drawing sample gap', () => {
    const coordinates: readonly (readonly [number, number])[] = [
      [0, 0], [140, 0], [260, 100], [260, 240], [120, 330],
      [0, 330], [-115, 245], [-120, 125], [-90, 0],
    ]
    const points = coordinates.map(([x, y]) => ({ x, y, surface: 'street' as const }))
    const draft = drawingEditor(points)
    draft.input.pointerDown({ id: 1, x: -90, y: 0 })
    draft.input.pointerMove({ id: 1, x: -78, y: 0 })
    draft.input.pointerUp({ id: 1, x: -66, y: 0 })

    expect(draft.editor().points.slice(0, points.length)).toEqual(points)
    expect(draft.editor().points.at(-1)).toMatchObject({ x: 0, y: 0 })
    expect(draft.path().closed).toBe(true)
    expect(draft.editor().history).toHaveLength(1)
  })

  it('pans and clamps zoom without emitting editor mutations', () => {
    const dispatch = vi.fn()
    const camera: EditorCamera = { x: 0, y: 0, zoom: 1 }
    const input = new EditorInputController({
      camera,
      tool: () => 'pan',
      surface: () => 'street',
      editor: () => createEditorState(),
      dispatch,
    })

    input.pointerDown({ id: 2, x: 100, y: 100 })
    input.pointerMove({ id: 2, x: 130, y: 80 })
    input.zoomBy(100)
    input.pointerCancel(2)
    input.pointerMove({ id: 2, x: 200, y: 200 })

    expect(camera).toEqual({ x: -30, y: 20, zoom: 2.7 })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('clamps wheel and pinch zoom-out to the same road-budget floor', () => {
    const viewport = { width: 390, height: 844 }
    const floor = 844 / 25_000
    const camera: EditorCamera = { x: 0, y: 0, zoom: 0.08 }
    const input = new EditorInputController({
      camera,
      viewport: () => viewport,
      tool: () => 'pan',
      surface: () => 'street',
      editor: () => createEditorState(),
      dispatch: vi.fn(),
    })
    input.zoomBy(-10)
    expect(camera.zoom).toBeCloseTo(floor)
    camera.zoom = 0.08
    input.pointerDown({ id: 1, x: 50, y: 200 })
    input.pointerDown({ id: 2, x: 250, y: 200 })
    input.pointerMove({ id: 2, x: 100, y: 200 })
    expect(camera.zoom).toBeCloseTo(floor)
    input.pointerMove({ id: 2, x: 80, y: 200 })
    expect(camera.zoom).toBeCloseTo(floor)
    input.pointerUp({ id: 1, x: 50, y: 200 })
    input.pointerUp({ id: 2, x: 80, y: 200 })
  })

  it('pinches around the gesture midpoint without painting, then requires a fresh touch', () => {
    const dispatch = vi.fn()
    const camera: EditorCamera = { x: 0, y: 0, zoom: 1 }
    const input = new EditorInputController({
      camera,
      viewport: () => ({ width: 200, height: 200 }),
      tool: () => 'draw',
      surface: () => 'street',
      editor: () => createEditorState(),
      dispatch,
    })
    input.pointerDown({ id: 1, x: 60, y: 100 })
    input.pointerDown({ id: 2, x: 140, y: 100 })
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'add-point' }))
    dispatch.mockClear()
    input.pointerMove({ id: 1, x: 40, y: 100 })
    input.pointerMove({ id: 2, x: 180, y: 100 })
    expect(camera.zoom).toBeGreaterThan(1)
    expect(dispatch).not.toHaveBeenCalled()
    const zoom = camera.zoom
    input.pointerUp({ id: 1, x: 40, y: 100 })
    input.pointerMove({ id: 2, x: 190, y: 100 })
    expect(camera.zoom).toBe(zoom)
    input.pointerUp({ id: 2, x: 180, y: 100 })
    expect(dispatch).not.toHaveBeenCalled()
    input.pointerDown({ id: 3, x: 50, y: 50 })
    input.pointerUp({ id: 3, x: 50, y: 50 })
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'add-point' }))
  })

  it.each(['draw', 'tree'] as const)(
    'rolls back a one-finger %s edit when a second finger starts navigation',
    (tool) => {
      let editor = createEditorState()
      const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
        editor = reduceEditor(editor, command)
      })
      const input = new EditorInputController({
        camera: { x: 0, y: 0, zoom: 1 },
        viewport: () => ({ width: 300, height: 300 }),
        tool: () => tool,
        surface: () => 'street',
        editor: () => editor,
        dispatch,
      })
      const original = editor
      input.pointerDown({ id: 1, x: 50, y: 50 })
      if (tool === 'draw') {
        input.pointerMove({ id: 1, x: 110, y: 50 })
      }
      expect(editor.points.length + editor.trees.length).toBeGreaterThan(0)
      input.pointerDown({ id: 2, x: 180, y: 50 })
      input.pointerMove({ id: 1, x: 30, y: 50 })
      input.pointerUp({ id: 1, x: 30, y: 50 })
      input.pointerUp({ id: 2, x: 180, y: 50 })
      expect(editor.points).toEqual(original.points)
      expect(editor.trees).toEqual(original.trees)
      expect(editor.history).toEqual(original.history)
      expect(editor.gestureStart).toBeNull()
      expect(dispatch).toHaveBeenCalledWith({ type: 'cancel-gesture' })
    },
  )

  it('preserves prior redo entries if a drawing touch turns into a pinch', () => {
    let editor = reduceEditor(createEditorState(), {
      type: 'add-point',
      point: { x: 10, y: 10, surface: 'street' },
    })
    editor = reduceEditor(editor, { type: 'undo' })
    expect(editor.future).toHaveLength(1)
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'draw',
      surface: () => 'street',
      editor: () => editor,
      dispatch: (command) => { editor = reduceEditor(editor, command) },
    })
    input.pointerDown({ id: 1, x: 50, y: 50 })
    expect(reduceEditor(editor, { type: 'redo' })).toBe(editor)
    input.pointerDown({ id: 2, x: 90, y: 50 })
    expect(editor.points).toHaveLength(0)
    expect(editor.history).toHaveLength(0)
    expect(editor.future).toHaveLength(1)
    expect(reduceEditor(editor, { type: 'redo' }).points).toHaveLength(1)
  })

  it('moves, paints, and erases the nearest editor content', () => {
    const dispatch = vi.fn()
    const camera: EditorCamera = { x: 0, y: 0, zoom: 1 }
    let tool: 'select' | 'paint' | 'erase' = 'select'
    const editor = createEditorState(
      [
        { x: 10, y: 10, surface: 'street' },
        { x: 100, y: 10, surface: 'street' },
      ],
      [{ x: 60, y: 60 }],
    )
    const input = new EditorInputController({
      camera,
      tool: () => tool,
      surface: () => 'mixed',
      editor: () => editor,
      path: () =>
        new TrackGeometryService().get({
          points: editor.points,
          terrain: editor.terrain,
        }).path,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 12, y: 12 })
    input.pointerMove({ id: 1, x: 25, y: 30 })
    input.pointerUp({ id: 1, x: 25, y: 30 })
    expect(dispatch).toHaveBeenCalledWith({
      type: 'move-point',
      index: 0,
      point: { x: 25, y: 30 },
    })

    dispatch.mockClear()
    tool = 'paint'
    input.pointerDown({ id: 2, x: 70, y: 12 })
    input.pointerUp({ id: 2, x: 70, y: 12 })
    expect(dispatch).toHaveBeenCalledWith({
      type: 'paint-point',
      index: 0,
      surface: 'street',
    })

    dispatch.mockClear()
    tool = 'erase'
    input.pointerDown({ id: 3, x: 60, y: 60 })
    input.pointerUp({ id: 3, x: 60, y: 60 })
    expect(dispatch).toHaveBeenCalledWith({
      type: 'erase-tree',
      index: 0,
    })
  })

  it('selects through finger jitter without moving a point, and allows selection after a deliberate drag', () => {
    let editor = createEditorState([
      { x: 0, y: 0, surface: 'street' },
      { x: 120, y: 0, surface: 'street' },
      { x: 120, y: 120, surface: 'street' },
    ])
    const onPointSelected = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'select',
      surface: () => 'street',
      editor: () => editor,
      dispatch: command => { editor = reduceEditor(editor, command) },
      onPointSelected,
    })

    // A tap near the control point can wobble without starting a move.
    input.pointerDown({ id: 1, x: 35, y: 0 })
    input.pointerMove({ id: 1, x: 39, y: 2 })
    input.pointerUp({ id: 1, x: 39, y: 2 })
    expect(editor.points[0]).toMatchObject({ x: 0, y: 0 })
    expect(editor.history).toHaveLength(0)
    expect(onPointSelected).toHaveBeenLastCalledWith(0)

    // Intentional movement still edits exactly once in the undo history.
    input.pointerDown({ id: 2, x: 0, y: 0 })
    input.pointerMove({ id: 2, x: 5, y: 2 })
    expect(editor.points[0]).toMatchObject({ x: 0, y: 0 })
    input.pointerMove({ id: 2, x: 20, y: 4 })
    expect(input.roadPointPreview()).toEqual({ index: 0, position: { x: 20, y: 4 } })
    expect(editor.points[0]).toMatchObject({ x: 0, y: 0 })
    expect(editor.history).toHaveLength(0)
    input.pointerUp({ id: 2, x: 23, y: 5 })
    expect(input.roadPointPreview()).toBeUndefined()
    expect(editor.points[0]).toMatchObject({ x: 23, y: 5 })
    expect(editor.history).toHaveLength(1)
    expect(onPointSelected).toHaveBeenLastCalledWith(null)

    input.pointerDown({ id: 3, x: 20, y: 4 })
    input.pointerUp({ id: 3, x: 20, y: 4 })
    expect(onPointSelected).toHaveBeenLastCalledWith(0)
    expect(editor.history).toHaveLength(1)
  })

  it('discards a road drag on pinch and validates its final position only on release', () => {
    const initial = createEditorState([
      { x: 0, y: 0, surface: 'street' },
      { x: 99_990, y: 0, surface: 'street' },
    ])
    let editor = initial
    const dispatch = vi.fn((command: Parameters<typeof applyEditorCommand>[1]) => {
      const result = applyEditorCommand(editor, command)
      editor = result.state
      return result.rejection
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'select', surface: () => 'street', editor: () => editor, dispatch,
    })
    input.pointerDown({ id: 1, x: 0, y: 0 })
    input.pointerMove({ id: 1, x: -50, y: 0 })
    expect(input.roadPointPreview()?.position.x).toBe(-50)
    input.pointerDown({ id: 2, x: 100, y: 0 })
    expect(input.roadPointPreview()).toBeUndefined()
    input.pointerUp({ id: 1, x: -60, y: 0 })
    input.pointerUp({ id: 2, x: 100, y: 0 })
    expect(dispatch.mock.calls.map(([command]) => command.type)).toEqual(['begin-gesture', 'cancel-gesture'])
    expect(editor).toEqual(initial)
    dispatch.mockClear()

    input.pointerDown({ id: 3, x: 0, y: 0 })
    input.pointerMove({ id: 3, x: -50, y: 0 })
    input.pointerUp({ id: 3, x: -60, y: 0 })
    expect(dispatch.mock.calls.map(([command]) => command.type)).toEqual(['begin-gesture', 'move-point', 'end-gesture'])
    expect(dispatch).toHaveNthReturnedWith(2, expect.objectContaining({ code: 'road-too-long' }))
    expect(editor).toEqual(initial)
    expect(input.roadPointPreview()).toBeUndefined()
  })

  it('selects a crossing context instead of an unrelated control point', () => {
    const dispatch = vi.fn()
    const onCrossingSelected = vi.fn()
    const editor = createEditorState([
      { x: -120, y: -100, surface: 'street' },
      { x: 120, y: 100, surface: 'street' },
      { x: -120, y: 100, surface: 'street' },
      { x: 120, y: -100, surface: 'street' },
      { x: -120, y: -100, surface: 'street' },
    ])
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'select',
      surface: () => 'street',
      editor: () => editor,
      path: () =>
        new TrackGeometryService().get({
          points: editor.points,
          terrain: editor.terrain,
        }).path,
      dispatch,
      onCrossingSelected,
    })

    input.pointerDown({ id: 9, x: 1, y: -2 })
    input.pointerUp({ id: 9, x: 1, y: -2 })

    expect(onCrossingSelected).toHaveBeenCalledWith('0:2')
    expect(input.selectedControlPoint()).toBe(-1)
  })

  it('paints the nearest authored section with the structure brush', () => {
    const dispatch = vi.fn()
    const editor = createEditorState([
      { x: 0, y: 0, surface: 'street' },
      { x: 100, y: 0, surface: 'street' },
      { x: 100, y: 100, surface: 'street' },
    ])
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'structure',
      surface: () => 'street',
      structure: () => 'overpass',
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 4, x: 45, y: 3 })
    input.pointerUp({ id: 4, x: 45, y: 3 })

    expect(dispatch).toHaveBeenCalledWith({
      type: 'paint-section-structure',
      index: 0,
      structure: 'overpass',
    })
  })

  it('previews world-space terrain cells independently of zoom', () => {
    const camera: EditorCamera = { x: 0, y: 0, zoom: 1 }
    const input = new EditorInputController({
      camera,
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill', radius: 48 }),
      editor: () => createEditorState(),
      dispatch: vi.fn(),
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    const atOneX = input.terrainImpactPreview()
    camera.zoom = 2
    input.pointerMove({ id: 1, x: 32, y: 32 })

    expect(input.terrainImpactPreview()).toEqual(atOneX)
  })

  it('commits one deduplicated terrain batch before ending on pointer-up', () => {
    const dispatch = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'water', radius: 48 }),
      editor: () => createEditorState(),
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    input.pointerMove({ id: 1, x: 16, y: 16 })
    input.pointerMove({ id: 1, x: 16, y: 16 })
    input.pointerUp({ id: 1, x: 16, y: 16 })

    const paint = dispatch.mock.calls.find(
      ([command]) => command.type === 'paint-terrain',
    )?.[0]
    expect(paint).toMatchObject({ type: 'paint-terrain', kind: 'water' })
    if (paint?.type !== 'paint-terrain') {
      throw new Error('Expected one terrain paint command')
    }
    const cells: readonly TerrainCellCoordinate[] = paint.cells
    expect(
      new Set(cells.map(({ column, row }) => `${column}:${row}`)).size,
    ).toBe(cells.length)
    expect(dispatch.mock.calls.map(([command]) => command.type)).toEqual([
      'begin-gesture',
      'paint-terrain',
      'end-gesture',
    ])
  })

  it('discards pending terrain painting on cancellation without an undo entry', () => {
    let editor = createEditorState()
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill', radius: 48 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    input.pointerCancel(1)

    expect(input.terrainImpactPreview()).toBeNull()
    expect(editor.terrain).toEqual(EMPTY_TERRAIN)
    expect(editor.history).toEqual([])
    expect(reduceEditor(editor, { type: 'undo' })).toBe(editor)
    expect(dispatch.mock.calls.map(([command]) => command.type)).toEqual([
      'begin-gesture',
      'cancel-gesture',
    ])
  })

  it('cancels pending terrain painting when a second pointer arrives', () => {
    let editor = createEditorState()
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill', radius: 96 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    input.pointerDown({ id: 2, x: 48, y: 48 })

    expect(input.terrainImpactPreview()).toBeNull()
    expect(editor.terrain).toEqual(EMPTY_TERRAIN)
    expect(editor.history).toEqual([])
    expect(reduceEditor(editor, { type: 'undo' })).toBe(editor)
    expect(dispatch.mock.calls.map(([command]) => command.type)).toEqual([
      'begin-gesture',
      'cancel-gesture',
    ])
  })

  it('cancels an active terrain gesture without a caller-managed pointer id', () => {
    let editor = createEditorState()
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill', radius: 48 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 7, x: 16, y: 16 })
    input.cancelActiveGesture()

    expect(input.terrainImpactPreview()).toBeNull()
    expect(editor.gestureStart).toBeNull()
    expect(editor.terrain).toEqual(EMPTY_TERRAIN)
  })

  it('sweeps sparse pointer samples into one continuous terrain transaction', () => {
    let editor = createEditorState()
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill', radius: 48 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    input.pointerMove({ id: 1, x: 336, y: 16 })
    const preview = input.terrainImpactPreview()
    input.pointerUp({ id: 1, x: 336, y: 16 })

    const columns = new Set(
      editor.terrain.cells
        .filter(({ row }) => row === 0)
        .map(({ column }) => column),
    )
    for (let column = -1; column <= 11; column += 1) {
      expect(columns.has(column)).toBe(true)
    }
    expect(preview?.cells).toHaveLength(editor.terrain.cells.length)
    expect(preview && planTerrainPaint(preview.baseTerrain, preview.cells, preview.kind)).toMatchObject({ terrain: editor.terrain })
    expect(preview?.dirtyCells.length).toBeGreaterThan(0)
    expect(preview?.revision).toBeGreaterThan(1)
    expect(editor.history).toHaveLength(1)
  })

  it('keeps preview revisions monotonic across cancelled strokes', () => {
    let editor = createEditorState()
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill', radius: 48 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    const firstRevision = input.terrainImpactPreview()?.revision
    input.pointerCancel(1)
    input.pointerDown({ id: 2, x: 336, y: 16 })
    const secondRevision = input.terrainImpactPreview()?.revision

    expect(firstRevision).toBeDefined()
    expect(secondRevision).toBeGreaterThan(firstRevision ?? 0)
  })

  it('rejects an edge-crossing terrain stroke without a partial command', () => {
    let editor = createEditorState()
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const onRejected = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'hill', radius: 48 }),
      editor: () => editor,
      dispatch,
      onRejected,
    })
    const edge =
      TERRAIN_LIMITS.maximumCoordinate * EMPTY_TERRAIN.cellSize + 16

    input.pointerDown({ id: 1, x: edge, y: 16 })
    input.pointerUp({ id: 1, x: edge, y: 16 })

    expect(onRejected).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'terrain-coordinate-bounds' }),
    )
    expect(
      dispatch.mock.calls.some(([command]) => command.type === 'paint-terrain'),
    ).toBe(false)
    expect(editor.terrain).toBe(EMPTY_TERRAIN)
    expect(editor.history).toEqual([])
  })

  it('reuses cached sparse cells on unchanged terrain preview revisions', () => {
    const terrain = normalizeTerrain({
      cells: Array.from({ length: 100 }, (_, index) => ({
        column: index % 10,
        row: Math.floor(index / 10),
        kind: 'hill',
      })),
    })
    let editor = createEditorState([], [], undefined, terrain)
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const iteration = vi.spyOn(terrain.cells, Symbol.iterator)
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'water', radius: 48 }),
      editor: () => editor,
      dispatch,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    expect(iteration).not.toHaveBeenCalled()
    input.terrainImpactPreview()
    expect(iteration).toHaveBeenCalledTimes(1)
    iteration.mockClear()
    input.pointerMove({ id: 1, x: 48, y: 16 })

    expect(iteration).not.toHaveBeenCalled()
    const firstPreview = input.terrainImpactPreview()
    const secondPreview = input.terrainImpactPreview()
    expect(firstPreview?.cells).toHaveLength(12)
    expect(secondPreview?.cells).toBe(firstPreview?.cells)
    expect(iteration).not.toHaveBeenCalled()
  })

  it('matches terrain paint plans for no-op, erase, and kind-change previews', () => {
    const hillCells = Array.from({ length: 9 }, (_, index) => ({
      column: (index % 3) - 1,
      row: Math.floor(index / 3) - 1,
      kind: 'hill' as const,
    }))
    const cases = [
      { terrain: normalizeTerrain({ cells: hillCells }), kind: 'hill' as const },
      { terrain: normalizeTerrain({ cells: hillCells }), kind: 'ground' as const },
      {
        terrain: normalizeTerrain({
          cells: hillCells.map((cell, index) =>
            index === 4 ? { ...cell, kind: 'water' as const } : cell,
          ),
        }),
        kind: 'water' as const,
      },
    ]

    for (const { terrain, kind } of cases) {
      let editor = createEditorState([], [], undefined, terrain)
      const input = new EditorInputController({
        camera: { x: 0, y: 0, zoom: 1 },
        tool: () => 'terrain',
        surface: () => 'street',
        terrainBrush: () => ({ kind, radius: 48 }),
        editor: () => editor,
        dispatch: (command) => {
          editor = reduceEditor(editor, command)
        },
      })
      input.pointerDown({ id: 1, x: 16, y: 16 })
      const preview = input.terrainImpactPreview()
      if (!preview) throw new Error('Expected terrain preview')
      const plan = planTerrainPaint(terrain, preview.cells, kind)

      expect(plan.ok).toBe(true)
      if (!plan.ok) continue
      expect(preview.cells).toEqual(plan.changedCells)
      expect(planTerrainPaint(preview.baseTerrain, preview.cells, kind)).toEqual(plan)
      if (kind === 'hill' && preview.cells.length === 0) {
        expect(planTerrainPaint(preview.baseTerrain, preview.cells, kind)).toEqual({ ok: true, terrain, changedCells: [] })
      }
    }
  })

  it('rejects an over-capacity stroke with feedback and no partial history', () => {
    const terrain = normalizeTerrain({
      cells: Array.from({ length: TERRAIN_LIMITS.maximumCells }, (_, index) => ({
        column: index % 200,
        row: Math.floor(index / 200),
        kind: 'hill',
      })),
    })
    let editor = createEditorState([], [], undefined, terrain)
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const onRejected = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'terrain',
      surface: () => 'street',
      terrainBrush: () => ({ kind: 'water', radius: 48 }),
      editor: () => editor,
      dispatch,
      onRejected,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    input.pointerUp({ id: 1, x: 16, y: 16 })

    expect(onRejected).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'terrain-capacity' }),
    )
    expect(
      dispatch.mock.calls.some(([command]) => command.type === 'paint-terrain'),
    ).toBe(false)
    expect(editor.terrain).toBe(terrain)
    expect(editor.history).toEqual([])
  })

  it('rejects in-water tree input with feedback while allowing dry placement', () => {
    const terrain = normalizeTerrain({
      cells: [{ column: 0, row: 0, kind: 'water' }],
    })
    let editor = createEditorState([], [], undefined, terrain)
    const dispatch = vi.fn((command: Parameters<typeof reduceEditor>[1]) => {
      editor = reduceEditor(editor, command)
    })
    const onRejected = vi.fn()
    const input = new EditorInputController({
      camera: { x: 0, y: 0, zoom: 1 },
      tool: () => 'tree',
      surface: () => 'street',
      editor: () => editor,
      dispatch,
      onRejected,
    })

    input.pointerDown({ id: 1, x: 16, y: 16 })
    input.pointerUp({ id: 1, x: 16, y: 16 })
    input.pointerDown({ id: 2, x: 48, y: 16 })
    input.pointerUp({ id: 2, x: 48, y: 16 })

    expect(onRejected).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'tree-in-water' }),
    )
    expect(editor.trees).toEqual([{ x: 48, y: 16 }])
    expect(editor.history).toHaveLength(1)
  })
})

function drawingEditor(points: readonly TrackPoint[] = []) {
  let editor = createEditorState(points)
  const geometry = new TrackGeometryService()
  const dispatch = (command: Parameters<typeof reduceEditor>[1]) => { editor = reduceEditor(editor, command) }
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'draw', surface: () => 'street',
    editor: () => editor, dispatch,
  })
  return { input, editor: () => editor, path: () => geometry.get(editor).path, dispatch }
}


it('drags a recovery checkpoint to the road and undoes the drag as one gesture', () => {
  const points = [
    { x: 0, y: 0, surface: 'street' as const },
    { x: 1_200, y: 0, surface: 'street' as const },
  ]
  let editor = createEditorState(points, [], undefined, undefined, {
    routeKind: 'point-to-point', recoveryCheckpoints: [0.25],
  })
  const geometry = new TrackGeometryService()
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'checkpoint', surface: () => 'street',
    editor: () => editor, path: () => geometry.get(editor).path,
    dispatch: command => { editor = reduceEditor(editor, command) },
  })
  input.pointerDown({ id: 1, x: 300, y: 0 })
  input.pointerMove({ id: 1, x: 600, y: 0 })
  input.pointerUp({ id: 1, x: 600, y: 0 })
  expect(editor.recoveryCheckpoints).toEqual([0.5])
  expect(editor.history).toHaveLength(1)
  editor = reduceEditor(editor, { type: 'undo' })
  expect(editor.recoveryCheckpoints).toEqual([0.25])
})

it('cancels checkpoint dragging when a second finger begins panning', () => {
  const points = [
    { x: 0, y: 0, surface: 'street' as const },
    { x: 1_200, y: 0, surface: 'street' as const },
  ]
  let editor = createEditorState(points, [], undefined, undefined, {
    routeKind: 'point-to-point', recoveryCheckpoints: [0.25],
  })
  const geometry = new TrackGeometryService()
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, tool: () => 'checkpoint', surface: () => 'street',
    editor: () => editor, path: () => geometry.get(editor).path,
    dispatch: command => { editor = reduceEditor(editor, command) },
  })
  input.pointerDown({ id: 1, x: 300, y: 0 })
  input.pointerMove({ id: 1, x: 540, y: 0 })
  expect(editor.recoveryCheckpoints).toEqual([0.45])
  input.pointerDown({ id: 2, x: 600, y: 0 })
  input.pointerUp({ id: 1, x: 540, y: 0 })
  input.pointerUp({ id: 2, x: 600, y: 0 })
  expect(editor.recoveryCheckpoints).toEqual([0.25])
  expect(editor.history).toHaveLength(0)
})
