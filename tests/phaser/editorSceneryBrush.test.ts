import { describe, expect, it, vi } from 'vitest'
import type { EditorUiState } from '@/application/appState'
import { reduceEditorUi, type EditorUiCommand } from '@/application/editor/editorUiReducer'
import { naturalSceneryTransform } from '@/application/editor/naturalSceneryTransform'
import { applyEditorCommand, createEditorState, type EditorCommand, type EditorState } from '@/domain/editor/editorState'
import type { Tree } from '@/domain/model'
import { MAX_SCENERY_PROPS, type SceneryProp } from '@/domain/track/trackEnvironment'
import { normalizeTerrain } from '@/domain/terrain/terrainField'
import { EditorInputController } from '@/phaser/input/editorInput'

const tree: Tree = { x: 100, y: 100, season: 'autumn', rotation: 9, scale: 1.2, variant: 3 }
const house: SceneryProp = { kind: 'city-house', x: 100, y: 100, rotation: 12, scale: 0.9, facing: 'north', variant: 4 }

function sceneryEditor(initial: EditorState) {
  let editor = initial
  let ui: EditorUiState = {
    tool: 'tree', sceneryChoice: 'erase-scenery', surface: 'street', structure: 'surface',
    terrainBrush: { mode: 'raise', radius: 48 }, grid: true, cameraRequest: null, selectedCrossing: null, selectedPoint: null,
  }
  const edit = (command: EditorUiCommand) => { ui = reduceEditorUi(ui, command, editor.environmentId) }
  const onRejected = vi.fn()
  const dispatch = (command: EditorCommand) => {
    const result = applyEditorCommand(editor, command)
    editor = result.state
    if (result.rejection) onRejected(result.rejection)
  }
  const input = new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 }, tool: () => ui.tool, surface: () => ui.surface, editor: () => editor, dispatch, onRejected,
    sceneryChoice: () => ui.sceneryChoice ?? 'tree', sceneryVariant: () => ui.sceneryVariant, sceneryCopy: () => ui.sceneryCopy,
    inspectingScenery: () => Boolean(ui.selectedScenery), onScenerySelected: target => edit({ type: 'select-editor-scenery', target }),
  })
  const tap = (x: number, y: number) => {
    input.pointerDown({ id: 1, x, y })
    input.pointerUp({ id: 1, x, y })
  }
  return { input, tap, edit, dispatch, onRejected, editor: () => editor, ui: () => ui }
}

describe('scenery copy brush input', () => {
  it.each([tree, house])('places a series of exact copies and undoes each stamp separately', copy => {
    const initial = 'kind' in copy ? createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [copy] })
      : createEditorState([], [copy])
    const items = (editor: EditorState) => 'kind' in copy ? editor.scenery : editor.trees
    const brush = sceneryEditor(initial)
    brush.edit({ type: 'set-editor-scenery-copy', copy })
    brush.tap(400, 400)
    brush.tap(800, 800)
    expect(items(brush.editor())).toEqual([copy, { ...copy, x: 400, y: 400 }, { ...copy, x: 800, y: 800 }])
    expect(brush.ui().sceneryCopy).toBe(copy)
    brush.dispatch({ type: 'undo' })
    expect(items(brush.editor())).toEqual([copy, { ...copy, x: 400, y: 400 }])
    brush.dispatch({ type: 'undo' })
    expect(items(brush.editor())).toEqual([copy])
  })

  it('selects existing scenery while copying over Erase and restores Erase', () => {
    const brush = sceneryEditor(createEditorState([], [tree]))
    brush.edit({ type: 'set-editor-scenery-copy', copy: tree })
    brush.tap(100, 100)
    expect(brush.ui().selectedScenery).toEqual({ type: 'tree', index: 0 })
    expect(brush.ui()).not.toHaveProperty('sceneryCopy')
    expect(brush.editor().trees).toEqual([tree])
    expect(brush.editor().history).toHaveLength(0)
    brush.tap(100, 100)
    expect(brush.editor().trees).toEqual([])
  })

  it('ignores drags and pinches over both empty ground and scenery', () => {
    const brush = sceneryEditor(createEditorState([], [tree]))
    brush.edit({ type: 'set-editor-scenery-copy', copy: tree })
    brush.input.pointerDown({ id: 1, x: 100, y: 100 })
    brush.input.pointerMove({ id: 1, x: 250, y: 250 })
    expect(brush.input.sceneryPreview()).toBeNull()
    brush.input.pointerUp({ id: 1, x: 250, y: 250 })
    brush.input.pointerDown({ id: 1, x: 400, y: 400 })
    brush.input.pointerUp({ id: 1, x: 450, y: 450 })
    brush.input.pointerDown({ id: 1, x: 400, y: 400 })
    brush.input.pointerDown({ id: 2, x: 500, y: 500 })
    brush.input.pointerUp({ id: 1, x: 400, y: 400 })
    brush.input.pointerUp({ id: 2, x: 500, y: 500 })
    expect(brush.editor().trees).toEqual([tree])
    expect(brush.editor().history).toHaveLength(0)
    expect(brush.ui().sceneryCopy).toBe(tree)
  })

  it('discards taps held across copy activation or cancellation', () => {
    const brush = sceneryEditor(createEditorState([], [tree]))
    brush.edit({ type: 'set-editor-scenery', choice: 'tree' })
    const empty = { id: 1, x: 400, y: 400 }
    brush.input.pointerDown(empty)
    brush.edit({ type: 'set-editor-scenery-copy', copy: tree })
    brush.input.pointerUp(empty)
    brush.input.pointerDown(empty)
    brush.edit({ type: 'set-editor-scenery-copy', copy: null })
    brush.input.pointerUp(empty)
    expect(brush.editor().trees).toEqual([tree])
    expect(brush.editor().history).toHaveLength(0)
  })

  it('discards a held copy tap when Undo restores scenery under the destination', () => {
    const restored = { x: 400, y: 400 }
    const brush = sceneryEditor(createEditorState([], [tree, restored]))
    brush.dispatch({ type: 'erase-tree', index: 1 })
    brush.edit({ type: 'set-editor-scenery-copy', copy: tree })
    const pointer = { id: 1, ...restored }
    brush.input.pointerDown(pointer)
    brush.dispatch({ type: 'undo' })
    brush.input.pointerUp(pointer)
    expect(brush.editor().trees).toEqual([tree, restored])
    expect(brush.editor().history).toHaveLength(0)
    expect(brush.ui().sceneryCopy).toBe(tree)

    brush.tap(800, 800)
    expect(brush.editor().trees).toEqual([tree, restored, { ...tree, x: 800, y: 800 }])
  })

  it('uses the existing validations for water, map bounds and prop capacity', () => {
    const terrain = normalizeTerrain({ cells: [{ column: 0, row: 0, kind: 'water' }] })
    const scenery = Array.from({ length: MAX_SCENERY_PROPS }, () => house)
    const brush = sceneryEditor(createEditorState([], [], undefined, terrain, { environmentId: 'cityscape', scenery }))
    brush.edit({ type: 'set-editor-scenery-copy', copy: house })
    brush.tap(16, 16)
    brush.tap(10_000_001, 100)
    brush.tap(400, 400)
    expect(brush.onRejected.mock.calls.map(([rejection]) => rejection.code)).toEqual([
      'tree-in-water', 'invalid-scenery-position', 'scenery-capacity',
    ])
    expect(brush.editor().scenery).toBe(scenery)
    expect(brush.editor().history).toHaveLength(0)
    expect(brush.ui().sceneryCopy).toBe(house)
  })
})

describe('Scenery over painted zones', () => {
  it('places a manual prop on a painted cell without removing its zone or using zone capacity', () => {
    const sceneryZones = [{ x: 3, y: 3, kind: 'forest', density: 100, seed: 7 }] as const
    const brush = sceneryEditor(createEditorState([], [], undefined, undefined, { sceneryZones }))
    brush.edit({ type: 'set-editor-scenery', choice: 'grass-boulder' })
    brush.tap(112, 112)
    expect(brush.editor().scenery).toMatchObject([{ kind: 'grass-boulder', x: 112, y: 112 }])
    expect(brush.editor().sceneryZones).toEqual(sceneryZones)
    expect(brush.onRejected).not.toHaveBeenCalled()
    brush.dispatch({ type: 'undo' })
    expect(brush.editor().scenery).toEqual([])
    expect(brush.editor().sceneryZones).toEqual(sceneryZones)
  })
})

describe('Random scenery brush input', () => {
  it('authors a natural transform only when adding a new Random placement', () => {
    const brush = sceneryEditor(createEditorState())
    brush.edit({ type: 'set-editor-scenery', choice: 'tree' })
    const position = { x: 100, y: 100 }
    const transform = naturalSceneryTransform('tree', position)
    brush.tap(position.x, position.y)
    expect(brush.editor().trees).toEqual([{ ...position, ...transform }])
    brush.input.pointerDown({ id: 1, ...position })
    brush.input.pointerUp({ id: 1, x: 400, y: 400 })
    expect(brush.editor().trees).toEqual([{ x: 400, y: 400, ...transform }])
    brush.edit({ type: 'set-editor-scenery', choice: 'tree', variant: 2 })
    brush.tap(800, 800)
    expect(brush.editor().trees[1]).toEqual({ x: 800, y: 800, variant: 2 })
  })
})
