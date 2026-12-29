// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditorState, reduceEditor, type EditorCommand } from '@/domain/editor/editorState'
import { DEFAULT_ZONE_BRUSH, type ZoneBrush } from '@/domain/editor/zoneBrush'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import { LEGACY_ZONE_CELLS, MAX_ZONE_CELLS, ZONE_CELL_SIZE, ZONE_WORLD_LIMIT, type ZoneCell } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { routeEditorCanvasPointer } from '@/phaser/input/editorCanvasPointer'
import { EditorInputController, type EditorTool } from '@/phaser/input/editorInput'

const dab = { id: 1, x: 16, y: 16 }
const brush: ZoneBrush = { ...DEFAULT_ZONE_BRUSH, radius: 16 }
const zone = { x: 0, y: 0, kind: 'forest', density: 80, seed: 0 } as const

function visiblePreview(input: EditorInputController, left = 0, right = 63) {
  return [...input.sceneryZonesPreview()?.inBounds({ left, top: 0, right, bottom: 31 }) ?? []]
}

function fixture(
  environmentId: TrackEnvironmentId = 'grass',
  appearance: Parameters<typeof createEditorState>[4] = {},
  selectedBrush: ZoneBrush = environmentId === 'cityscape' ? { ...brush, kind: 'city-park' } : brush,
) {
  let editor = createEditorState([], [], undefined, undefined, { ...appearance, environmentId })
  let tool: EditorTool = 'zone'
  let editing = false
  const onZoneSelected = vi.fn()
  const dispatch = vi.fn((command: EditorCommand) => { editor = reduceEditor(editor, command) })
  const onRejected = vi.fn()
  const input = new EditorInputController({
    tool: () => tool, surface: () => 'street', zoneBrush: () => selectedBrush, zoneEditMode: () => editing, onZoneSelected, editor: () => editor,
    camera: { x: 0, y: 0, zoom: 1 }, dispatch, onRejected,
  })
  return { input, editor: () => editor, dispatch, onRejected, onZoneSelected, edit: (next: boolean) => { editing = next }, setTool: (next: EditorTool) => { tool = next } }
}

describe('editor scenery zone pointer gestures', () => {
  it('previews an uncommitted sweep and adds the release endpoint in one undo step', () => {
    const { input, editor, dispatch } = fixture()
    input.pointerDown(dab)
    input.pointerMove({ ...dab, x: 48 })
    expect(visiblePreview(input)).toEqual([zone, { ...zone, x: 1 }])
    expect(input.texturePaintPreview()).toBeUndefined()
    expect(editor().sceneryZones).toEqual([])
    expect(dispatch).not.toHaveBeenCalled()

    input.pointerUp({ ...dab, x: 112 })
    const committed = editor().sceneryZones
    expect(committed).toEqual(Array.from({ length: 4 }, (_, x) => ({ ...zone, x })))
    expect(input.sceneryZonesPreview()).toBeUndefined()
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'set-scenery-zones', zones: committed })
    expect(editor().history).toHaveLength(1)
    input.pointerDown(dab)
    input.pointerUp(dab)
    expect(editor().history).toHaveLength(1)
    dispatch({ type: 'undo' })
    expect(editor().sceneryZones).toEqual([])
    dispatch({ type: 'redo' })
    expect(editor().sceneryZones).toBe(committed)
  })

  it('previews the far end of a large sweep before committing all accepted cells', () => {
    const { input, editor, dispatch } = fixture()
    const x = LEGACY_ZONE_CELLS
    const left = x * ZONE_CELL_SIZE
    const end = { ...dab, x: left + dab.x }
    input.pointerDown(dab)
    input.pointerMove(end)
    expect(visiblePreview(input, left, left + ZONE_CELL_SIZE - 1)).toEqual([{ ...zone, x }])
    expect(dispatch).not.toHaveBeenCalled()
    input.pointerUp(end)
    expect(editor().sceneryZones).toHaveLength(LEGACY_ZONE_CELLS + 1)
    expect(editor().sceneryZones.at(-1)).toEqual({ ...zone, x })
    expect(editor().history).toHaveLength(1)
  })

  it('discards a preview on pinch, pointer cancellation or leaving the tool before release', () => {
    const { input, dispatch, setTool } = fixture()
    const second = { id: 2, x: 72, y: 72 }
    input.pointerDown(dab)
    expect(input.sceneryZonesPreview()).toBeDefined()
    input.pointerDown(second)
    expect(input.navigationActive()).toBe(true)
    expect(input.sceneryZonesPreview()).toBeUndefined()
    expect(input.texture.cursor()).toBeUndefined()
    input.pointerUp(second)
    input.pointerUp(dab)
    input.pointerDown(dab)
    input.pointerCancel(dab.id)
    input.pointerDown(dab)
    setTool('select')
    input.pointerUp(dab)
    expect(input.sceneryZonesPreview()).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
  })

  it.each(['grass', 'cityscape'] as const)('clips at capacity and commits accepted %s zone edits as one undo step', environmentId => {
    const { input, editor, dispatch, onRejected } = fixture(environmentId)
    const originalKind = environmentId === 'cityscape' ? 'city-old-town' : 'rocky'
    const paintedKind = environmentId === 'cityscape' ? 'city-park' : 'forest'
    const base = Array.from({ length: MAX_ZONE_CELLS }, (_, x): ZoneCell => ({ ...zone, x, kind: originalKind, density: 31 }))
    dispatch({ type: 'set-scenery-zones', zones: base })
    const historyBefore = editor().history.length
    dispatch.mockClear()
    input.pointerDown(dab)
    expect(visiblePreview(input, 0, 31)).toEqual([{ ...zone, kind: paintedKind }])
    input.pointerMove({ ...dab, x: -16 })
    input.pointerMove({ ...dab, x: -32 })
    expect(input.texture.cursor()?.rejected).toBe(true)
    input.pointerUp(dab)
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'zone-capacity' }))
    expect(activeSceneryZones(editor())).toHaveLength(MAX_ZONE_CELLS)
    expect(activeSceneryZones(editor())[0]).toEqual({ ...zone, kind: paintedKind })
    expect(input.sceneryZonesPreview()).toBeUndefined()
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'set-scenery-zones', zones: expect.any(Array) })
    expect(editor().history).toHaveLength(historyBefore + 1)
    if (environmentId === 'cityscape') expect(editor().sceneryZones).toEqual([])
  })

  it('still cancels an out-of-bounds stroke without changing saved zones', () => {
    const { input, editor, dispatch, onRejected } = fixture()
    const base = [{ ...zone, kind: 'rocky' as const }]
    dispatch({ type: 'set-scenery-zones', zones: base })
    dispatch.mockClear()
    input.pointerDown(dab)
    input.pointerMove({ ...dab, x: ZONE_WORLD_LIMIT })
    input.pointerUp(dab)
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'zone-bounds' }))
    expect(activeSceneryZones(editor())).toEqual(base)
    expect(input.sceneryZonesPreview()).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('paints the active City layer, selects a region only on tap, and cancels selection on pinch', () => {
    const { input, editor, dispatch, edit, onZoneSelected } = fixture('cityscape')
    input.pointerDown(dab)
    input.pointerUp({ ...dab, x: 48 })
    expect(activeSceneryZones(editor())).toEqual([{ ...zone, kind: 'city-park' }, { ...zone, x: 1, kind: 'city-park' }])
    expect(editor().sceneryZones).toEqual([])
    dispatch.mockClear()
    edit(true)
    input.pointerDown(dab)
    expect(input.texture.cursor()?.selecting).toBe(true)
    input.pointerUp(dab)
    expect(onZoneSelected).toHaveBeenCalledExactlyOnceWith({ x: 0, y: 0 })
    expect(dispatch).not.toHaveBeenCalled()
    onZoneSelected.mockClear()
    input.pointerDown(dab)
    input.pointerDown({ id: 2, x: 72, y: 72 })
    input.pointerUp({ id: 2, x: 72, y: 72 })
    input.pointerUp(dab)
    expect(onZoneSelected).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('commits the Casino Strip into Desert zones while preserving both inactive layers', () => {
    const meadow = [zone]
    const cityscapeAppearance = { sceneryZones: [{ ...zone, kind: 'city-park' as const }] }
    const { input, editor, dispatch } = fixture('desert', { sceneryZones: meadow, cityscapeAppearance }, { ...brush, kind: 'desert-strip' })
    const strip = { ...zone, kind: 'desert-strip' }

    input.pointerDown(dab)
    expect(visiblePreview(input)).toEqual([strip])
    expect(editor().desertAppearance).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
    input.pointerUp({ ...dab, x: 48 })

    const committed = activeSceneryZones(editor())
    expect(committed).toEqual([strip, { ...strip, x: 1 }])
    expect(editor().desertAppearance?.sceneryZones).toBe(committed)
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'set-scenery-zones', zones: committed })
    expect(editor().sceneryZones).toBe(meadow)
    expect(editor().cityscapeAppearance).toBe(cityscapeAppearance)
  })

  it.each([
    { environmentId: 'grass', kind: 'forest' }, { environmentId: 'cityscape', kind: 'city-park' },
    { environmentId: 'desert', kind: 'desert-strip' }, { environmentId: 'kids-room', kind: 'kids-crafts' },
  ] as const)('routes hover and commits the zone brush in $environmentId', ({ environmentId, kind }) => {
    const selectedBrush = { ...brush, kind }
    const { input, editor, dispatch } = fixture(environmentId, {}, selectedBrush)
    const canvas = Object.assign(document.createElement('canvas'), { hasPointerCapture: () => false })
    const move = new PointerEvent('pointermove', { pointerType: 'mouse' })
    expect(routeEditorCanvasPointer(canvas, move, { input, sample: () => dab, canStart: true, canHover: true })).toBe(true)
    expect(input.texture.cursor()).toEqual({ brush: selectedBrush, position: { x: dab.x, y: dab.y } })
    expect(dispatch).not.toHaveBeenCalled()
    input.pointerDown(dab)
    input.pointerUp(dab)
    const zones = [{ ...zone, kind }]
    expect(activeSceneryZones(editor())).toEqual(zones)
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'set-scenery-zones', zones })
  })

  it('leaves scenery zones untouched while panning', () => {
    const { input, dispatch, setTool } = fixture('kids-room', {}, { ...brush, kind: 'kids-crafts' })
    setTool('pan')
    expect(input.texture.hover(dab)).toBe(false)
    input.pointerDown(dab)
    input.pointerUp(dab)
    expect(input.sceneryZonesPreview()).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
  })
})
