import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { beginDriftDraft } from '@/application/editor/driftDraft'
import type { AppSnapshot } from '@/application/appState'
import { createEditorState, reduceEditor } from '@/domain/editor/editorState'
import { street } from '@/domain/race/driftLayouts'
import { fitEditorCamera } from '@/phaser/camera/editorCamera'
import { DriftEditorLayer } from '@/phaser/rendering/driftEditorLayer'

function draft(points: readonly { x: number; y: number }[], issue: string | undefined): AppSnapshot {
  const state = {
    overlay: { type: 'none' }, mode: 'editor', currentTrack: null, tracks: [], paused: false,
    editor: createEditorState([], []),
    editorUi: { tool: 'draw', surface: 'street', structure: 'overpass', grid: false, cameraRequest: null,
      selectedCrossing: null, selectedPoint: null, terrainBrush: { mode: 'raise', radius: 48 } },
    scoresByTrack: {}, preferences: {} as AppSnapshot['preferences'], notice: null,
  } satisfies AppSnapshot
  const prepared = beginDriftDraft(state, 'home', { routeKind: 'point-to-point', points: street(points), laps: 1, seconds: 100 }, undefined, 'blue')
  if (!prepared.driftEditor) throw new Error('Expected a Drift draft')
  return { ...prepared, driftEditor: { ...prepared.driftEditor, issue } }
}

function fixture() {
  const graphics = { setDepth: vi.fn().mockReturnThis(), destroy: vi.fn() }
  const layer = new DriftEditorLayer({ add: { graphics: () => graphics } } as unknown as Phaser.Scene)
  return { layer, graphics }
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
    const { layer, graphics } = fixture()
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
    expect(graphics.destroy).toHaveBeenCalledOnce()
  })

  it('keeps framing from the compound corridor while an appearance gesture is open', () => {
    const { layer } = fixture()
    const state = draft([{ x: -4_000, y: 400 }, { x: 5_300, y: 400 }], undefined)
    const editor = reduceEditor(state.editor, { type: 'begin-gesture' })
    expect(editor.gestureStart).not.toBeNull()
    expect(layer.framingPoints({ ...state, editor })).toEqual(layer.framingPoints(state))
    const edited = reduceEditor(editor, { type: 'add-point', point: { x: 7_000, y: 380, surface: 'street' } })
    expect(layer.framingPoints({ ...state, editor: edited })).toBe(edited.points)
  })

  it('shares a stable closed control array with editor geometry and zone placement for circuits', () => {
    const { layer } = fixture()
    const state = draft([{ x: 5_300, y: 400 }, { x: 6_200, y: 400 }, { x: 6_200, y: 1_100 }], undefined)
    const editor = { ...state.editor, routeKind: 'circuit' } as const
    const controls = layer.geometryPoints(editor)
    expect(controls.slice(0, -1)).toEqual(editor.points)
    expect(controls.at(-1)).toBe(editor.points[0])
    expect(layer.geometryPoints(editor)).toBe(controls)
    expect(layer.geometryPoints(state.editor)).toBe(state.editor.points)
  })
})
