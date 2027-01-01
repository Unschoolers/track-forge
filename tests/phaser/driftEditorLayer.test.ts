import { describe, expect, it, vi } from 'vitest'
import { driftEditorState } from '../fixtures/driftEditor'
import type { AppSnapshot } from '@/application/appState'
import { reduceEditor } from '@/domain/editor/editorState'
import { street } from '@/domain/race/driftLayouts'
import { fitEditorCamera } from '@/phaser/camera/editorCamera'
import { DriftEditorLayer, showDriftCones } from '@/phaser/rendering/driftEditorLayer'

function draft(points: readonly { x: number; y: number }[], issue: string | undefined): AppSnapshot {
  const prepared = driftEditorState({ routeKind: 'point-to-point', points: street(points), laps: 1, seconds: 100 })
  if (!prepared.driftEditor) throw new Error('Expected a Drift draft')
  return { ...prepared, driftEditor: { ...prepared.driftEditor, issue } }
}

function fixture() {
  const markings = { setCourse: vi.fn(), hide: vi.fn(), render: vi.fn(), invalidate: vi.fn(), destroy: vi.fn() }
  return { layer: new DriftEditorLayer(markings), markings }
}

describe('Drift editor framing', () => {
  it('uses the normal blank pose and fits real off-lot draft controls without requiring a playable route', () => {
    const { layer } = fixture()
    const viewport = { width: 390, height: 844 }
    expect(fitEditorCamera(layer.framingPoints(draft([], 'Add at least 2 points.')), viewport)).toEqual({ x: 0, y: 0, zoom: 1 })
    const incomplete = draft([{ x: -1_800, y: 2_900 }], 'Add at least 2 points.')
    expect(layer.framingPoints(incomplete)).toBe(incomplete.editor.points)
    expect(fitEditorCamera(layer.framingPoints(incomplete), viewport)).toEqual({ x: -1_800, y: 2_900, zoom: 1 })
  })

  it('frames the full cone corridor of a playable route that crosses the former lot', () => {
    const { layer, markings } = fixture()
    const state = draft([{ x: -4_000, y: 400 }, { x: 5_300, y: 400 }], undefined)
    const extent = layer.framingPoints(state)
    expect(extent[0]).toEqual({ x: expect.any(Number), y: expect.any(Number) })
    expect(extent[0]?.x).toBeLessThan(-4_000)
    expect(extent[1]?.x).toBeGreaterThan(5_300)
    expect(extent[0]?.y).toBeLessThan(400)
    expect(extent[1]?.y).toBeGreaterThan(400)

    const viewport = { width: 844, height: 390, coveredAreas: [{ left: 0, right: 180, top: 0, bottom: 390 }] }
    const camera = fitEditorCamera(extent, viewport)
    for (const point of extent) {
      const screenX = (point.x - camera.x) * camera.zoom + viewport.width / 2
      expect(screenX).toBeGreaterThan(180)
      expect(screenX).toBeLessThan(844)
    }
    layer.destroy()
    expect(markings.destroy).toHaveBeenCalledOnce()
  })

  it('keeps framing from the compound corridor while an appearance gesture is open', () => {
    const { layer } = fixture()
    const state = draft([{ x: -4_000, y: 400 }, { x: 5_300, y: 400 }], undefined)
    const editor = reduceEditor(state.editor, { type: 'begin-gesture' })
    expect(editor.gestureStart).not.toBeNull()
    expect(layer.framingPoints({ ...state, editor })).toEqual(layer.framingPoints(state))
    const edited = reduceEditor(editor, { type: 'add-point', point: { x: 7_000, y: 380, surface: 'street' } })
    expect(layer.framingPoints({ ...state, editor: edited })).toBe(edited.points)
    expect(showDriftCones({ ...state, editor })).toBe(true)
    expect(showDriftCones({ ...state, editor: edited })).toBe(false)
    expect(showDriftCones(draft(edited.points, 'Leave more space between sections.'))).toBe(false)
    expect(showDriftCones({ ...state, editor: reduceEditor(edited, { type: 'cancel-gesture' }) })).toBe(true)
  })

  it('hides cones during a road stroke and restores them on cancellation without recompiling', () => {
    const { layer, markings } = fixture()
    const view = { centerX: 200, centerY: 0, width: 390, height: 844, zoom: 1, rotation: 0 }
    const state = draft([{ x: 0, y: 0 }, { x: 400, y: 0 }], undefined)
    layer.render(state, view)
    const editor = reduceEditor(reduceEditor(state.editor, { type: 'begin-gesture' }),
      { type: 'add-point', point: { x: 490, y: 0, surface: 'street' } })
    layer.render({ ...state, editor }, view)
    expect(markings.hide).toHaveBeenCalledOnce()
    layer.render({ ...state, editor: reduceEditor(editor, { type: 'cancel-gesture' }) }, view)
    expect(markings.setCourse).toHaveBeenCalledOnce()
    expect(markings.render).toHaveBeenCalledTimes(2)
  })

  it('shares a stable closed control array with editor geometry and zone placement for circuits', () => {
    const state = draft([{ x: 5_300, y: 400 }, { x: 6_200, y: 400 }, { x: 6_200, y: 1_100 }], undefined)
    const open = reduceEditor(state.editor, { type: 'set-route-kind', routeKind: 'circuit' })
    expect(open.points).toEqual(state.editor.points)
    const editor = reduceEditor(open, { type: 'add-point', point: { x: 5_300, y: 400, surface: 'street' } })
    expect(editor.points.slice(0, -1)).toEqual(state.editor.points)
    expect(editor.points.at(-1)).toMatchObject({ x: 5_300, y: 400 })
    expect(reduceEditor(editor, { type: 'normalize-loop' }).points).toBe(editor.points)
  })
})
