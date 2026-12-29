// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditorState, reduceEditor, type EditorCommand } from '@/domain/editor/editorState'
import { activeTexturePaint } from '@/domain/track/environmentAppearance'
import { DEFAULT_TEXTURE_BRUSH, MAX_PAINT_CHUNKS, PAINT_GRID, PAINT_SAMPLES } from '@/domain/track/texturePaint'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { routeEditorCanvasPointer } from '@/phaser/input/editorCanvasPointer'
import { EditorInputController, type EditorTool } from '@/phaser/input/editorInput'

function fixture(environmentId: TrackEnvironmentId = 'grass', appearance: Parameters<typeof createEditorState>[4] = {}, brush = DEFAULT_TEXTURE_BRUSH) {
  let editor = createEditorState([], [], undefined, undefined, { ...appearance, environmentId })
  let tool: EditorTool = 'texture'
  const dispatch = vi.fn((command: EditorCommand) => { editor = reduceEditor(editor, command) })
  const onRejected = vi.fn()
  const camera = { x: 0, y: 0, zoom: 1 }
  const input = new EditorInputController({
    camera, tool: () => tool, surface: () => 'street', textureBrush: () => brush,
    editor: () => editor, dispatch, onRejected,
  })
  return { camera, input, editor: () => editor, dispatch, onRejected, setTool: (next: EditorTool) => { tool = next } }
}

describe('editor texture pointer gestures', () => {
  it('previews a drag and commits its release endpoint in one undo step', () => {
    const { input, editor, dispatch } = fixture()
    input.pointerDown({ id: 1, x: 0, y: 0 })
    input.pointerMove({ id: 1, x: 260, y: 0 })
    const preview = input.texturePaintPreview()

    expect(preview?.some(chunk => chunk.x === 1)).toBe(true)
    expect(editor().texturePaint).toEqual([])
    expect(dispatch).not.toHaveBeenCalled()

    input.pointerUp({ id: 1, x: 600, y: 0 })
    const committed = editor().texturePaint
    expect(committed.some(chunk => chunk.x === 2)).toBe(true)
    expect(input.texturePaintPreview()).toBeUndefined()
    expect(editor().history).toHaveLength(1)
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'set-texture-paint', paint: committed })
    dispatch({ type: 'undo' })
    expect(editor().texturePaint).toEqual([])
    dispatch({ type: 'redo' })
    expect(editor().texturePaint).toBe(committed)
  })

  it('commits Casino terrazzo into Desert paint while preserving both inactive layers', () => {
    const meadow = [{ x: 0, y: 0, data: 'P'.repeat(PAINT_SAMPLES) }]
    const cityscapeAppearance = { texturePaint: [{ x: 0, y: 0, data: 'f'.repeat(PAINT_SAMPLES) }] }
    const { input, editor, dispatch } = fixture('desert', { texturePaint: meadow, cityscapeAppearance }, { ...DEFAULT_TEXTURE_BRUSH, material: 2 })
    const pointer = { id: 1, x: 128, y: 128 }

    input.pointerDown(pointer)
    expect(input.texturePaintPreview()?.[0]?.data).toContain('v')
    expect(editor().desertAppearance).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
    input.pointerUp(pointer)

    const committed = activeTexturePaint(editor())
    expect(committed[0]?.data).toContain('v')
    expect(editor().desertAppearance?.texturePaint).toBe(committed)
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'set-texture-paint', paint: committed })
    expect(editor().texturePaint).toBe(meadow)
    expect(editor().cityscapeAppearance).toBe(cityscapeAppearance)
  })

  it('discards a draft when pinching, cancelling or switching tools', () => {
    const { input, dispatch, setTool } = fixture()
    input.pointerDown({ id: 1, x: 0, y: 0 })
    expect(input.texturePaintPreview()).toBeDefined()
    input.pointerDown({ id: 2, x: 0, y: 80 })
    expect(input.navigationActive()).toBe(true)
    expect(input.texturePaintPreview()).toBeUndefined()
    expect(input.texture.cursor()).toBeUndefined()
    input.pointerUp({ id: 2, x: 0, y: 80 })
    input.pointerMove({ id: 1, x: 400, y: 0 })
    input.pointerUp({ id: 1, x: 400, y: 0 })

    input.pointerDown({ id: 3, x: 60, y: 80 })
    input.pointerCancel(3)
    input.pointerDown({ id: 4, x: 60, y: 80 })
    setTool('select')
    input.pointerUp({ id: 4, x: 60, y: 90 })
    expect(dispatch).not.toHaveBeenCalled()
    expect(input.texturePaintPreview()).toBeUndefined()
  })

  it('reports capacity once and discards the complete stroke', () => {
    const { input, dispatch, editor, onRejected } = fixture()
    const paint = Array.from({ length: MAX_PAINT_CHUNKS }, (_, x) => ({
      x, y: 0, data: 'B'.repeat(PAINT_GRID ** 2),
    }))
    dispatch({ type: 'set-texture-paint', paint })
    dispatch.mockClear()
    input.pointerDown({ id: 1, x: 100, y: 100 })
    expect(input.texturePaintPreview()).toBeDefined()
    input.pointerMove({ id: 1, x: -100, y: 100 })
    input.pointerMove({ id: 1, x: -200, y: 100 })
    input.pointerUp({ id: 1, x: -300, y: 100 })

    expect(onRejected).toHaveBeenCalledOnce()
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ code: 'texture-capacity' }))
    expect(input.texturePaintPreview()).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
    expect(editor().texturePaint).toBe(paint)
  })

  it('checks Grass availability and maps both mouse and touch cursors through the camera', () => {
    const disabled = fixture('kids-room')
    const pointer = { id: 1, x: 100, y: 120 }
    expect(disabled.input.texture.hover(pointer)).toBe(false)
    disabled.input.pointerDown(pointer)
    disabled.input.pointerUp(pointer)
    expect(disabled.dispatch).not.toHaveBeenCalled()

    const { camera, input, dispatch } = fixture()
    camera.zoom = 2
    expect(input.texture.hover(pointer)).toBe(true)
    expect(input.texture.cursor()?.position).toEqual({ x: 50, y: 60 })
    expect(dispatch).not.toHaveBeenCalled()
    input.texture.clearCursor()
    expect(input.texture.cursor()).toBeUndefined()
    input.pointerDown(pointer)
    expect(input.texture.cursor()?.position).toEqual({ x: 50, y: 60 })
    input.pointerUp(pointer)
    expect(input.texture.cursor()).toBeUndefined()
  })

  it('routes only supported canvas hover events without starting a gesture', () => {
    const { input, dispatch } = fixture()
    const canvas = Object.assign(document.createElement('canvas'), { hasPointerCapture: () => false })
    const sample = vi.fn(() => ({ id: 1, x: 100, y: 120 }))
    const options = { input, sample, canStart: true, canHover: true }
    const mouseMove = new PointerEvent('pointermove', { pointerType: 'mouse' })
    const touchMove = new PointerEvent('pointermove', { pointerType: 'touch' })

    expect(routeEditorCanvasPointer(canvas, mouseMove, { ...options, canHover: false })).toBe(false)
    expect(routeEditorCanvasPointer(canvas, touchMove, options)).toBe(false)
    expect(sample).not.toHaveBeenCalled()
    expect(input.texture.cursor()).toBeUndefined()

    expect(routeEditorCanvasPointer(canvas, mouseMove, options)).toBe(true)
    expect(input.texture.cursor()?.position).toEqual({ x: 100, y: 120 })
    expect(routeEditorCanvasPointer(canvas, new PointerEvent('pointerleave'), options)).toBe(true)
    expect(input.texture.cursor()).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
  })

})
